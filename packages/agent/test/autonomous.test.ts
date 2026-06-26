import { describe, it, expect } from "vitest";
import { UISpecSchema, type IntentTurn } from "@anr/protocol";
import type { GenerateOptions, LLMProvider, LLMResult } from "@anr/llm";
import { createNotesCapability } from "@anr/cap-notes";
import {
  Agent,
  CapabilityRegistry,
  isHeavyIntent,
  isLocalIntent,
  stripHeavyMarker,
  parseReport,
  buildAutonomousSpec,
} from "../src/index.js";

/** Records every call so we can assert which path handled the turn. */
class FakeProvider implements LLMProvider {
  readonly name: string;
  calls = 0;
  last?: GenerateOptions;
  private i = 0;
  constructor(name: string, private readonly queue: LLMResult[]) {
    this.name = name;
  }
  async generate(opts: GenerateOptions): Promise<LLMResult> {
    this.calls += 1;
    this.last = opts;
    const r = this.queue[Math.min(this.i, this.queue.length - 1)];
    this.i += 1;
    return r ?? { text: "", toolCalls: [] };
  }
}

function turn(text: string): IntentTurn {
  return { input: { kind: "text", text }, sessionId: "s1" };
}

describe("isHeavyIntent", () => {
  it("flags research / multi-step / analysis goals", () => {
    expect(isHeavyIntent("AI 에이전트 시장을 조사해줘")).toBe(true);
    expect(isHeavyIntent("경쟁사 3곳을 비교 분석해서 정리해줘")).toBe(true);
    expect(isHeavyIntent("research the best vector databases and compare them")).toBe(true);
    expect(isHeavyIntent("/deep summarize my week")).toBe(true);
  });

  it("leaves simple intents on the fast path", () => {
    expect(isHeavyIntent("할 일 보여줘")).toBe(false);
    expect(isHeavyIntent("이번 달 달력 보여줘")).toBe(false);
    expect(isHeavyIntent("'장보기' 노트 만들어줘")).toBe(false);
    expect(isHeavyIntent("")).toBe(false);
  });
});

describe("isLocalIntent (router: local-fast vs OpenClaw-default)", () => {
  it("keeps local-data ops + greetings on the fast path", () => {
    expect(isLocalIntent("할 일 보여줘")).toBe(true);
    expect(isLocalIntent("이번 달 달력 보여줘")).toBe(true);
    expect(isLocalIntent("'장보기' 노트 만들어줘")).toBe(true);
    expect(isLocalIntent("이거 기억해줘")).toBe(true);
    expect(isLocalIntent("안녕!")).toBe(true);
    expect(isLocalIntent("고마워")).toBe(true);
    expect(isLocalIntent("")).toBe(true);
  });

  it("routes everything else (web/research/general) to OpenClaw", () => {
    expect(isLocalIntent("AI 에이전트 시장을 조사해줘")).toBe(false);
    expect(isLocalIntent("테슬라 최근 주가 알려줘")).toBe(false);
    expect(isLocalIntent("내 지메일 최근 메일 보여줘")).toBe(false);
    expect(isLocalIntent("오늘 서울 날씨 어때")).toBe(false);
    expect(isLocalIntent("/deep 할 일 정리")).toBe(false); // explicit deep marker overrides
  });
});

describe("stripHeavyMarker", () => {
  it("removes an explicit opt-in marker", () => {
    expect(stripHeavyMarker("/deep summarize my week")).toBe("summarize my week");
    expect(stripHeavyMarker("심층: 시장 조사")).toBe("시장 조사");
    expect(stripHeavyMarker("그냥 질문")).toBe("그냥 질문");
  });
});

describe("parseReport", () => {
  it("extracts a trailing JSON object and keeps prose as summary fallback", () => {
    const text =
      "조사 결과 핵심은 세 가지입니다. 자세한 내용은 아래와 같습니다.\n" +
      '{"title":"시장 조사","plan":[{"text":"검색","status":"done"},{"text":"분석","status":"done"}],"summary":"시장은 빠르게 성장 중.","sources":["https://example.com"]}';
    const r = parseReport(text);
    expect(r.title).toBe("시장 조사");
    expect(r.plan?.length).toBe(2);
    expect(r.plan?.[0]?.status).toBe("done");
    expect(r.summary).toBe("시장은 빠르게 성장 중.");
    expect(r.sources?.[0]).toContain("example.com");
  });

  it("degrades to raw prose when there is no JSON", () => {
    const r = parseReport("그냥 평범한 답변입니다.");
    expect(r.summary).toBe("그냥 평범한 답변입니다.");
    expect(r.plan).toBeUndefined();
  });

  it("tolerates string-only plan items", () => {
    const r = parseReport('{"plan":["검색하기","요약하기"],"summary":"ok"}');
    expect(r.plan?.map((s) => s.text)).toEqual(["검색하기", "요약하기"]);
  });
});

describe("buildAutonomousSpec", () => {
  it("produces a valid Screen with heading, plan, summary, sources", () => {
    const spec = buildAutonomousSpec("시장 조사", {
      title: "시장 조사",
      plan: [{ text: "검색", status: "done" }],
      summary: "결론입니다.",
      sources: ["https://example.com"],
    });
    const parsed = UISpecSchema.safeParse(spec);
    expect(parsed.success).toBe(true);
    expect(spec.type).toBe("Screen");
    expect(spec.children?.[0]?.type).toBe("Heading");
  });

  it("is valid even with an empty report", () => {
    const parsed = UISpecSchema.safeParse(buildAutonomousSpec("goal", {}));
    expect(parsed.success).toBe(true);
  });
});

describe("Agent autonomous routing", () => {
  const report =
    "핵심 요약입니다. 두 번째 문장.\n" +
    '{"title":"심층 결과","plan":[{"text":"리서치","status":"done"}],"summary":"핵심 요약입니다.","sources":["https://e.com"]}';

  it("delegates a heavy intent to the OpenClaw provider and synthesizes a canvas", async () => {
    const fast = new FakeProvider("fast", [{ text: "", toolCalls: [] }]);
    const auto = new FakeProvider("openclaw", [{ text: report, toolCalls: [] }]);
    const agent = new Agent(fast, new CapabilityRegistry().register(createNotesCapability()), {
      autonomous: auto,
    });

    const res = await agent.runTurn(turn("AI 에이전트 시장을 조사해서 정리해줘"));

    expect(auto.calls).toBe(1); // OpenClaw handled the goal
    // The autonomous path owns the screen — it carries the OpenClaw badge,
    // never the normal routing loop's output.
    const badge = JSON.stringify(res.ui ?? {});
    expect(badge).toContain("OpenClaw");
    expect(res.ui?.type).toBe("Screen");
    expect(res.speech).toContain("핵심 요약입니다.");
    expect(res.canvasId).toBeTypeOf("string"); // saved as a canvas
  });

  it("falls back to the fast loop when OpenClaw returns nothing", async () => {
    const fast = new FakeProvider("fast", [{ text: "여기 있어요.", toolCalls: [] }]);
    const auto = new FakeProvider("openclaw", [{ text: "", toolCalls: [] }]);
    const agent = new Agent(fast, new CapabilityRegistry().register(createNotesCapability()), {
      autonomous: auto,
    });

    const res = await agent.runTurn(turn("경쟁사를 비교 분석해줘"));

    expect(auto.calls).toBe(1);
    expect(fast.calls).toBeGreaterThanOrEqual(1); // normal loop ran
    expect(res.speech).toBe("여기 있어요.");
  });

  it("does not touch the autonomous provider for simple intents", async () => {
    const fast = new FakeProvider("fast", [{ text: "목록이에요.", toolCalls: [] }]);
    const auto = new FakeProvider("openclaw", [{ text: report, toolCalls: [] }]);
    const agent = new Agent(fast, new CapabilityRegistry().register(createNotesCapability()), {
      autonomous: auto,
    });

    await agent.runTurn(turn("할 일 보여줘"));

    expect(auto.calls).toBe(0);
    expect(fast.calls).toBeGreaterThanOrEqual(1);
  });
});
