import {
  UISpecSchema,
  requiresConfirmation,
  type IntentTurn,
  type Lang,
  type PendingAction,
  type RefineRequest,
  type RefineResult,
  type SideEffect,
  type TurnResult,
  type UISpec,
} from "@anr/protocol";
import type { LLMProvider, Message, ToolSchema } from "@anr/llm";
import { CapabilityRegistry, type HostCapability } from "./registry.js";
import {
  buildOrchestratorSystem,
  buildAutonomousSystem,
  REFINE_SYSTEM,
  GENERATIVE_SYSTEM,
  CAPABILITY_CODEGEN_SYSTEM,
} from "./prompts.js";
import {
  isLocalIntent,
  stripHeavyMarker,
  parseReport,
  buildAutonomousSpec,
} from "./autonomous.js";
import {
  GenerativeUICache,
  signature,
  wantsGenerative,
  dataToUISpec,
} from "./generative.js";
import {
  CREATE_CAPABILITY_TOOL,
  validateGeneratedCode,
  type Sandbox,
} from "./sandbox.js";

export interface AgentOptions {
  maxSteps?: number;
  /** template-match score at/above which a template wins over generation */
  strongTemplateScore?: number;
  /** isolated runner for generated capabilities; enables system.createCapability */
  sandbox?: Sandbox;
  /**
   * Use model "thinking" for the tool-routing loop. Off by default: routing to
   * explicit typed tools rarely needs deep reasoning and thinking roughly
   * doubles latency on hosted GLM. Generation/refine keep their own settings.
   */
  routingThinking?: boolean;
  /**
   * Returns known facts about the user (from the memory store) to inject into
   * the routing system prompt so the agent acts on them without an explicit recall.
   */
  userContext?: () => Promise<string | undefined> | string | undefined;
  /**
   * Optional OpenClaw (or any) provider used for "heavy" autonomous intents:
   * deep multi-step research/analysis. When set, runTurn delegates qualifying
   * intents to it and synthesizes the result into a canvas. Absent → the agent
   * behaves exactly as before (no regression). Destructive actions are NOT run
   * on this path — they still flow through the normal permission gate.
   */
  autonomous?: LLMProvider;
  /** Decide whether an intent is "heavy" enough for the autonomous path. */
  heavyIntent?: (text: string) => boolean;
}

/** A tool's result captured during the turn, used as data for generative UI. */
interface Gathered {
  tool: string;
  result: unknown;
}

export class Agent {
  private readonly provider: LLMProvider;
  private readonly registry: CapabilityRegistry;
  private readonly maxSteps: number;
  private readonly strongTemplateScore: number;
  private readonly sandbox?: Sandbox;
  private readonly routingThinking: boolean;
  private readonly autonomous?: LLMProvider;
  private readonly heavyIntent: (text: string) => boolean;
  readonly cache = new GenerativeUICache();

  constructor(
    provider: LLMProvider,
    registry: CapabilityRegistry,
    options: AgentOptions = {},
  ) {
    this.provider = provider;
    this.registry = registry;
    this.maxSteps = options.maxSteps ?? 4;
    this.strongTemplateScore = options.strongTemplateScore ?? 2;
    this.sandbox = options.sandbox;
    this.routingThinking = options.routingThinking ?? false;
    this.userContext = options.userContext;
    this.autonomous = options.autonomous;
    // OpenClaw is now the DEFAULT path: anything that isn't a local-data op or a
    // trivial greeting is delegated to it (active web crawling → UI synthesis).
    this.heavyIntent = options.heavyIntent ?? ((t) => !isLocalIntent(t));
  }

  private readonly userContext?: () => Promise<string | undefined> | string | undefined;

  /** Tool schemas offered to the model, plus the create-capability meta-tool. */
  private toolList(): ToolSchema[] {
    const tools = this.registry.toolSchemas();
    if (this.sandbox) tools.push(CREATE_CAPABILITY_TOOL);
    return tools;
  }

  /** Run one intent: tool-calling loop, then project a UI. */
  async runTurn(intent: IntentTurn): Promise<TurnResult> {
    const lang: Lang = intent.lang ?? "en";

    // Heavy/multi-step intents → delegate to the OpenClaw deep agent (when one
    // is configured). Any failure (gateway down, bad output) falls through to
    // the normal fast loop, so the app never regresses when OpenClaw is absent.
    if (this.autonomous && this.heavyIntent(intent.input.text)) {
      const auto = await this.runAutonomous(intent.input.text, lang).catch(() => undefined);
      if (auto) return auto;
    }

    const messages: Message[] = [
      { role: "user", content: intent.input.text },
    ];
    const actionsTaken: { tool: string; args: unknown }[] = [];
    const gathered: Gathered[] = [];
    const handledCaps = new Set<HostCapability>();
    let tools = this.toolList();
    let finalText = "";

    const base = buildOrchestratorSystem(lang);
    const facts = this.userContext ? await this.userContext() : undefined;
    const system = facts
      ? `${base}\n\nKnown facts about the user (use when relevant):\n${facts}`
      : base;

    for (let step = 0; step < this.maxSteps; step++) {
      const res = await this.provider.generate({
        system,
        messages,
        tools,
        thinking: this.routingThinking,
      });

      if (res.toolCalls.length === 0) {
        finalText = res.text.trim();
        break;
      }

      messages.push({
        role: "assistant",
        content: res.text,
        toolCalls: res.toolCalls,
      });

      for (const call of res.toolCalls) {
        // 1) create-capability meta-tool (generative capability + sandbox)
        if (call.name === "system.createCapability" && this.sandbox) {
          const result = await this.handleCreateCapability(call.arguments);
          if (result.capability) {
            handledCaps.add(result.capability);
            tools = this.toolList(); // expose the new tools next step
          }
          messages.push({
            role: "tool",
            name: call.name,
            toolCallId: call.id,
            content: JSON.stringify(result.report),
          });
          continue;
        }

        // 2) permission gate: destructive/sensitive tools need confirmation
        const sideEffect = this.registry.sideEffectOf(call.name);
        if (sideEffect && requiresConfirmation(sideEffect)) {
          const pending: PendingAction = {
            tool: call.name,
            args: call.arguments,
            sideEffect: sideEffect as "destructive" | "sensitive",
            label: describeAction(call.name, call.arguments),
          };
          // Hold here: do not execute. The shell shows a confirmation overlay
          // (driven by `confirm`); the previous screen stays behind it.
          return {
            speech: "이 작업은 실행 전에 확인이 필요해요.",
            actionsTaken,
            confirm: pending,
          };
        }

        // 3) normal execution
        let resultStr: string;
        try {
          const result = await this.registry.execute(call.name, call.arguments);
          actionsTaken.push({ tool: call.name, args: call.arguments });
          gathered.push({ tool: call.name, result });
          const cap = this.registry.capabilityForTool(call.name);
          if (cap) handledCaps.add(cap);
          resultStr = JSON.stringify(result);
        } catch (err) {
          resultStr = JSON.stringify({
            error: err instanceof Error ? err.message : String(err),
          });
        }
        messages.push({
          role: "tool",
          name: call.name,
          toolCallId: call.id,
          content: resultStr,
        });
      }
    }

    const proj = await this.projectUI(intent.input.text, handledCaps, gathered);
    return {
      speech: finalText || undefined,
      ui: proj.ui,
      actionsTaken,
      canvasId: proj.canvasId,
    };
  }

  /**
   * Delegate a heavy goal to the OpenClaw deep agent, then synthesize its result
   * into a saved canvas. Returns undefined (so runTurn falls back to the normal
   * loop) when no autonomous provider is set, the gateway is unreachable, or the
   * output can't be turned into a valid screen. This path only researches and
   * synthesizes; it never executes destructive tools (those keep the gate).
   */
  async runAutonomous(rawGoal: string, lang: Lang = "en"): Promise<TurnResult | undefined> {
    const provider = this.autonomous;
    if (!provider) return undefined;
    const goal = stripHeavyMarker(rawGoal);

    const res = await provider.generate({
      system: buildAutonomousSystem(lang),
      messages: [{ role: "user", content: goal }],
      maxTokens: 4096,
    });
    const text = res.text.trim();
    if (!text) return undefined;

    const report = parseReport(text);

    // Visual pass: turn the findings into an infographic (Chart/Diagram/Cards)
    // rather than a wall of text. Falls back to the plain summary on failure.
    let visualNodes: UISpec["children"];
    const visual = await this.generateUI(`${goal} (시각적 인포그래픽으로 정리)`, {
      summary: report.summary,
      keyPoints: report.plan?.map((p) => p.text),
      sources: report.sources,
    }).catch(() => undefined);
    if (visual && visual.type === "Screen" && Array.isArray(visual.children)) {
      visualNodes = visual.children;
    }

    const parsed = UISpecSchema.safeParse(buildAutonomousSpec(goal, report, visualNodes));
    if (!parsed.success) return undefined;
    const ui = parsed.data;

    const canvasId = await this.saveCanvas(goal, ui);
    return {
      speech: report.summary ? firstSentence(report.summary) : "심층 작업을 마쳤어요.",
      ui: withCanvasToolbar(ui, canvasId),
      actionsTaken: [],
      canvasId,
    };
  }

  /**
   * Execute a previously-held destructive/sensitive action after the user has
   * confirmed it. Bypasses the gate (approval already granted) and re-projects.
   */
  async confirmAndRun(action: PendingAction): Promise<TurnResult> {
    let error: string | undefined;
    try {
      await this.registry.execute(action.tool, action.args);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    const cap = this.registry.capabilityForTool(action.tool);
    let ui: UISpec | undefined;
    const templateId = cap?.templates?.[0]?.id;
    if (cap && templateId) {
      ui = await this.buildFromTemplate({ capability: cap, templateId, score: 99 });
    }
    return {
      speech: error ? `실행 실패: ${error}` : "확인됨 — 작업을 실행했어요.",
      ui,
      actionsTaken: error ? [] : [{ tool: action.tool, args: action.args }],
    };
  }

  /**
   * Execute a single tool directly from a UI interaction (e.g. tapping a list
   * item), with no LLM round-trip. Honors the permission gate and renders the
   * result with the action's `view` template (falling back to a data view).
   */
  async runAction(req: {
    tool: string;
    args?: unknown;
    view?: string;
  }): Promise<TurnResult> {
    const sideEffect = this.registry.sideEffectOf(req.tool);
    if (sideEffect && requiresConfirmation(sideEffect)) {
      const pending: PendingAction = {
        tool: req.tool,
        args: req.args ?? {},
        sideEffect: sideEffect as "destructive" | "sensitive",
        label: describeAction(req.tool, req.args),
      };
      return { speech: "이 작업은 실행 전에 확인이 필요해요.", actionsTaken: [], confirm: pending };
    }

    let result: unknown;
    try {
      result = await this.registry.execute(req.tool, req.args ?? {});
    } catch (e) {
      return { speech: `실행 실패: ${e instanceof Error ? e.message : String(e)}`, actionsTaken: [] };
    }

    const cap = this.registry.capabilityForTool(req.tool);
    let ui: UISpec | undefined;
    if (cap) {
      const tpl = req.view
        ? cap.templates?.find((t) => t.id === req.view)
        : cap.templates?.[0];
      if (tpl) {
        const parsed = UISpecSchema.safeParse(tpl.build(result));
        if (parsed.success) ui = parsed.data;
      }
      if (!ui) ui = dataToUISpec([{ tool: req.tool, result }]);
    }
    // Surface a canvas id so the shell can persist refine edits back to it:
    // opening a canvas carries the id in args; creating/updating returns the
    // saved note's id (so a refined-but-unlinked screen becomes a real canvas).
    let canvasId: string | undefined;
    if (req.view === "notes.canvas") {
      const id = (req.args as { id?: unknown } | undefined)?.id;
      if (typeof id === "string") canvasId = id;
    } else if (req.tool === "notes.create" || req.tool === "notes.update") {
      const id = (result as { id?: unknown } | undefined)?.id;
      if (typeof id === "string") canvasId = id;
    }
    return {
      ui,
      actionsTaken: [{ tool: req.tool, args: req.args ?? {} }],
      canvasId,
    };
  }

  /** Generate, sandbox, validate, and register a brand-new capability. */
  private async handleCreateCapability(
    rawArgs: unknown,
  ): Promise<{ report: unknown; capability?: HostCapability }> {
    if (!this.sandbox) return { report: { created: false, error: "no sandbox" } };
    const args = rawArgs as { name?: unknown; purpose?: unknown };
    const name = typeof args.name === "string" ? args.name.replace(/[^a-z0-9]/gi, "").toLowerCase() : "";
    const purpose = typeof args.purpose === "string" ? args.purpose : "";
    if (!name || !purpose) {
      return { report: { created: false, error: "name and purpose are required" } };
    }
    try {
      const code = await this.generateCapabilityCode(name, purpose);
      validateGeneratedCode(code); // static safety scan (throws on violation)
      const capability = await this.sandbox.run({ name, purpose, code });
      this.registry.register(capability);
      return {
        report: {
          created: true,
          capability: name,
          tools: capability.tools.map((t) => t.name),
        },
        capability,
      };
    } catch (e) {
      return {
        report: { created: false, error: e instanceof Error ? e.message : String(e) },
      };
    }
  }

  private async generateCapabilityCode(
    name: string,
    purpose: string,
  ): Promise<string> {
    const res = await this.provider.generate({
      system: CAPABILITY_CODEGEN_SYSTEM,
      messages: [
        { role: "user", content: `Capability name: ${name}\nPurpose: ${purpose}` },
      ],
      thinking: false,
      temperature: 0.2,
      maxTokens: 3072,
    });
    return stripFences(res.text);
  }

  /**
   * Decide how to render: a fixed template when one strongly fits, otherwise
   * generate a vocabulary-constrained UISpec from the gathered data. The result
   * is always a valid UISpec (validated; never invalid leaks out).
   */
  private async projectUI(
    intentText: string,
    handledCaps: Set<HostCapability>,
    gathered: Gathered[],
  ): Promise<{ ui?: UISpec; canvasId?: string }> {
    const pool =
      handledCaps.size > 0
        ? [...handledCaps]
        : [...this.registry.capabilities()];
    const best = chooseTemplate(pool, intentText, handledCaps.size > 0);

    const forceGenerative = wantsGenerative(intentText);
    const templateWins =
      !forceGenerative && best !== undefined && best.score >= this.strongTemplateScore;

    if (templateWins && best) {
      const fromTemplate = await this.buildFromTemplate(best);
      if (fromTemplate) return { ui: fromTemplate };
    }

    // Only generate when there's actually something to show: an explicit
    // compose request, gathered data, or at least a weak template match. A bare
    // conversational turn ("hello") yields speech only, no UI.
    const shouldGenerate =
      forceGenerative || gathered.length > 0 || (best !== undefined && best.score > 0);
    if (shouldGenerate) {
      const sig = signature(intentText);
      const wasCached = this.cache.lookup(sig) !== undefined;
      const generated = await this.generateUI(intentText, gathered);
      if (generated) {
        // Persist freshly generated UI as a canvas item so it's saved and shows
        // up in the canvas list, and can be edited right away.
        const canvasId = wasCached ? undefined : await this.saveCanvas(intentText, generated);
        return { ui: withCanvasToolbar(generated, canvasId), canvasId };
      }
    }

    // Fallback: any matching template…
    if (best) {
      const fromTemplate = await this.buildFromTemplate(best);
      if (fromTemplate) return { ui: fromTemplate };
    }
    // …else a deterministic data view so generated/novel features never error out.
    if (gathered.length > 0) return { ui: dataToUISpec(gathered) };
    return {};
  }

  /** Save a generated UI onto a new canvas item; returns its id (best-effort). */
  private async saveCanvas(intentText: string, spec: UISpec): Promise<string | undefined> {
    if (!this.registry.resolve("notes.create")) return undefined;
    const title = intentText.trim().replace(/\s+/g, " ").slice(0, 50) || "생성된 화면";
    try {
      const created = await this.registry.execute("notes.create", { title, spec });
      const id = (created as { id?: unknown }).id;
      return typeof id === "string" ? id : undefined;
    } catch {
      return undefined; // non-fatal: the screen still shows even if saving fails
    }
  }

  private async buildFromTemplate(
    choice: TemplateChoice,
  ): Promise<UISpec | undefined> {
    const { capability, templateId } = choice;
    const template = capability.templates?.find((t) => t.id === templateId);
    const resource = capability.resources[0];
    if (!template || !resource) return undefined;
    let data: unknown = undefined;
    try {
      data = await capability.readResource(resource.name);
    } catch {
      data = undefined;
    }
    const parsed = UISpecSchema.safeParse(template.build(data));
    return parsed.success ? parsed.data : undefined;
  }

  /**
   * Generate a UISpec for a template-less intent. Cache-aware: a repeated intent
   * is served instantly (and promoted past a threshold) without calling the LLM.
   */
  async generateUI(
    intentText: string,
    data: unknown,
  ): Promise<UISpec | undefined> {
    const sig = signature(intentText);
    const hit = this.cache.lookup(sig);
    if (hit) {
      this.cache.bump(sig);
      return hit.spec;
    }

    const hasData =
      Array.isArray(data) ? data.length > 0 : data != null && Object.keys(data as object).length > 0;
    const dataStr = hasData ? `\n\nDATA:\n${JSON.stringify(data)}` : "";
    const messages: Message[] = [
      { role: "user", content: `Intent: ${intentText}${dataStr}\n\nReturn the UISpec as JSON.` },
    ];

    const spec =
      (await this.tryStructuredSpec(GENERATIVE_SYSTEM, messages, true)) ??
      (await this.tryStructuredSpec(GENERATIVE_SYSTEM, messages, false));
    if (!spec) return undefined;

    this.cache.record(sig, spec);
    return spec;
  }

  /** Live UI refinement via guided JSON, with a schemaless fallback. */
  async refine(req: RefineRequest): Promise<RefineResult> {
    const userMsg =
      `CURRENT UISpec:\n${JSON.stringify(req.current)}\n\n` +
      `Command: ${req.command}\n\n` +
      `Return the NEXT UISpec as a single JSON object.`;
    const messages: Message[] = [{ role: "user", content: userMsg }];

    const next =
      (await this.tryStructuredSpec(REFINE_SYSTEM, messages, true)) ??
      (await this.tryStructuredSpec(REFINE_SYSTEM, messages, false));
    if (next) return { next, note: `Applied: ${req.command}` };

    // give up safely — keep the current screen
    return { next: req.current, note: "Couldn't apply that — screen unchanged." };
  }

  /**
   * Ask the model for a UISpec JSON (guided or schemaless), then guarantee
   * validity by re-validating against the zod schema. Returns undefined on any
   * failure so callers can fall back.
   */
  private async tryStructuredSpec(
    system: string,
    messages: Message[],
    useSchema: boolean,
  ): Promise<UISpec | undefined> {
    try {
      const res = await this.provider.generate({
        system,
        messages,
        guidedJson: useSchema ? UISpecSchema : undefined,
        thinking: false,
        temperature: 0.2,
        maxTokens: 4096,
      });
      const obj = extractJson(res.text);
      if (!obj) return undefined;
      const parsed = UISpecSchema.safeParse(obj);
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  }

}

interface TemplateChoice {
  capability: HostCapability;
  templateId: string;
  score: number;
}

function chooseTemplate(
  caps: HostCapability[],
  intentText: string,
  allowZeroScore: boolean,
): TemplateChoice | undefined {
  const text = intentText.toLowerCase();
  let best: TemplateChoice | undefined;
  for (const cap of caps) {
    for (const t of cap.templates ?? []) {
      let score = 0;
      for (const hint of t.intentHints) {
        const h = hint.toLowerCase();
        if (text.includes(h)) score += 2;
        else if (h.split(/\s+/).some((w) => w.length > 2 && text.includes(w)))
          score += 1;
      }
      if (!best || score > best.score) {
        best = { capability: cap, templateId: t.id, score };
      }
    }
  }
  if (!best) return undefined;
  if (best.score === 0 && !allowZeroScore) return undefined;
  return best;
}

/**
 * Prepend the canvas toolbar (← 목록 / 🗑 삭제) to a freshly-generated canvas so
 * the controls are present consistently — on first creation AND when reopened
 * from the list (notes.canvas adds the same id-tagged toolbar, never doubling).
 */
function withCanvasToolbar(ui: UISpec, canvasId: string | undefined): UISpec {
  if (!canvasId) return ui;
  const inner = ui.type === "Screen" && Array.isArray(ui.children) ? ui.children : [ui];
  if ((inner[0] as UISpec | undefined)?.id === "canvas-toolbar") return ui;
  const toolbar: UISpec = {
    type: "Row",
    id: "canvas-toolbar",
    children: [
      {
        type: "Button",
        props: { label: "← Back" },
        actions: { onPress: { kind: "tool", tool: "notes.search", args: { query: "" }, view: "notes.list" } },
      },
      {
        type: "Button",
        props: { label: "🗑 Delete" },
        actions: { onPress: { kind: "tool", tool: "notes.delete", args: { id: canvasId }, view: "notes.list" } },
      },
    ],
  };
  return { type: "Screen", children: [toolbar, ...inner] };
}

/** A short, one-line speech line from a possibly multi-sentence summary. */
function firstSentence(summary: string): string {
  const s = summary.trim().replace(/\s+/g, " ");
  const m = s.match(/^.*?[.!?。!?](\s|$)/);
  const first = (m ? m[0] : s).trim();
  return first.length > 160 ? `${first.slice(0, 157)}…` : first;
}

function describeAction(tool: string, args: unknown): string {
  const a = args as Record<string, unknown> | undefined;
  const id = a && typeof a.id === "string" ? ` (${a.id})` : "";
  return `Run ${tool}${id}`;
}

/** Strip ```code fences``` and surrounding prose from a model code block. */
function stripFences(text: string): string {
  const fence = text.match(/```(?:[a-z]+)?\s*([\s\S]*?)```/i);
  return (fence?.[1] ?? text).trim();
}

function extractJson(text: string): unknown {
  if (!text) return undefined;
  let s = text.trim();
  // strip ```json ... ``` fences if present
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) s = fence[1].trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return undefined;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    return undefined;
  }
}
