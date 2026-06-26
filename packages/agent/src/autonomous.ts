import type { UISpec, UINode } from "@anr/protocol";

/**
 * Heavy-intent routing + result synthesis for the OpenClaw autonomous path.
 *
 * "Heavy" intents (research, multi-step analysis, reports, planning) are
 * delegated to the OpenClaw gateway, which runs its own deep agentic loop.
 * Everything else stays on the fast GLM routing loop. This module is pure and
 * deterministic so it can be unit-tested without a model or a live gateway.
 */

/** A single step in the plan OpenClaw reports back. */
export interface PlanStep {
  text: string;
  /** done | doing | todo | (unknown → bullet) */
  status?: string;
}

export interface AutonomousReport {
  title?: string;
  plan?: PlanStep[];
  summary?: string;
  sources?: string[];
}

const HEAVY_SIGNALS: RegExp[] = [
  // Korean: research / analysis / synthesis / planning
  /조사|리서치|분석|비교|알아\s*봐|찾아\s*봐|찾아\s*줘|찾아서|정리해|요약해|보고서|리포트|로드맵|전략|계획\s*세워|플랜|심층|깊이\s*있게/,
  // English: research / analysis / synthesis / planning
  /\b(research|investigate|analy[sz]e|compare|summari[sz]e|report|road\s*map|strategy|plan\b|deep[\s-]?dive|look\s+into|gather|benchmark)\b/i,
  // Google Workspace / mail — handled by OpenClaw (gog skill), not the fast loop
  /지메일|gmail|받은편지함|inbox|구글\s*(메일|캘린더|드라이브|독스|문서|시트|연락처|워크스페이스)|google\s*(mail|calendar|drive|docs|sheets|contacts|workspace)|(이메일|메일)\s*(확인|읽|보여|검색|왔|온|정리|요약)/i,
];

/**
 * Should this intent be delegated to the OpenClaw deep agent? Conservative on
 * purpose: simple "show my tasks / open the calendar" intents must stay fast.
 * (Kept for compatibility; the router now uses isLocalIntent — OpenClaw is the
 * default for anything that isn't a local-data op or a trivial greeting.)
 */
export function isHeavyIntent(text: string): boolean {
  const t = text.trim();
  if (t.length === 0) return false;
  // Explicit opt-in markers a power user can prefix.
  if (/^\s*(\/deep|\/agent|심층:|에이전트:)/i.test(t)) return true;
  return HEAVY_SIGNALS.some((re) => re.test(t));
}

// Intents that stay on the fast GLM path: local-data capability ops (tasks,
// calendar, notes/canvas, gallery, memory) + trivial greetings. EVERYTHING ELSE
// (research, web, current info, general questions) now goes to OpenClaw, which
// actively crawls the internet and we synthesize its result into a canvas.
const LOCAL_SIGNALS: RegExp[] = [
  /할\s*일|투두|todo|태스크|일정\s*(추가|등록|삭제|수정|완료|보여|확인|목록)/i, // tasks
  /캘린더|달력|이번\s*달\s*일정|내\s*일정|월간|주간\s*일정/i, // calendar
  /노트|캔버스|메모장|초기\s*설정|설정\s*화면|계정\s*연결/i, // notes/canvas/settings
  /갤러리|사진첩|내\s*사진|이미지\s*목록/i, // gallery
  /기억해|기억하고|기억나|기억해줘|remember|메모리|잊어/i, // memory
];
const TRIVIAL_INTENT =
  /^((안녕|하이+|헬로|반가|고마|고맙|감사|좋아|알겠|아니)[가-힣]*|(네|응|예|굿|ㅇㅋ|오케이)|(hi|hello|hey|thanks?|thank you|ok(ay)?|yes|no|good)|👍)[.!?~\s]*$/i;

/**
 * True when the intent should stay on the fast local GLM path (local-data ops
 * or a trivial greeting). False → route to OpenClaw (active crawl + UI build).
 */
export function isLocalIntent(text: string): boolean {
  const t = text.trim();
  if (t.length === 0) return true; // nothing to crawl
  // Explicit deep markers force OpenClaw even if it looks local.
  if (/^\s*(\/deep|\/agent|심층:|에이전트:)/i.test(t)) return false;
  if (TRIVIAL_INTENT.test(t)) return true;
  return LOCAL_SIGNALS.some((re) => re.test(t));
}

/** Strip a leading explicit marker so the goal handed to OpenClaw is clean. */
export function stripHeavyMarker(text: string): string {
  return text.replace(/^\s*(\/deep|\/agent|심층:|에이전트:)\s*/i, "").trim();
}

/**
 * Parse OpenClaw's free-text answer into a structured report. OpenClaw is asked
 * (via AUTONOMOUS_SYSTEM) to end with a JSON object; we extract it leniently and
 * always degrade to using the raw prose as the summary.
 */
export function parseReport(text: string): AutonomousReport {
  const raw = text.trim();
  const json = extractLastJsonObject(raw);
  if (json) {
    const report = coerceReport(json);
    // Fall back to the prose if the JSON omitted a summary.
    if (!report.summary) report.summary = stripJsonTail(raw) || raw;
    return report;
  }
  return { summary: raw };
}

/**
 * Build a deterministic, always-valid canvas from a parsed report. When
 * `visualNodes` is given (a generative visual pass over the findings), it
 * replaces the plain summary text so the canvas is an infographic, not a wall
 * of text — the badge/plan/sources stay as provenance.
 */
export function buildAutonomousSpec(
  goal: string,
  report: AutonomousReport,
  visualNodes?: UINode[],
): UISpec {
  const children: UINode[] = [];

  const title = (report.title ?? goal).trim().slice(0, 80) || "심층 작업 결과";
  children.push({ type: "Heading", props: { text: title } });
  children.push({
    type: "Row",
    children: [{ type: "Badge", props: { text: "🦞 OpenClaw 심층 에이전트" } }],
  });

  const plan = (report.plan ?? []).filter((s) => s.text.trim().length > 0);
  if (plan.length > 0) {
    children.push({
      type: "Section",
      props: { title: "진행 계획" },
      children: [
        {
          type: "List",
          children: plan.map((step, i) => ({
            type: "ListItem",
            id: `plan-${i}`,
            props: { title: `${statusIcon(step.status)} ${step.text.trim()}` },
          })),
        },
      ],
    });
  }

  const visual = (visualNodes ?? []).filter((n) => n && n.type !== "Heading");
  const summary = (report.summary ?? "").trim();
  if (visual.length > 0) {
    children.push({ type: "Section", props: { title: "결과" }, children: visual });
  } else if (summary.length > 0) {
    children.push({
      type: "Section",
      props: { title: "결과" },
      children: [{ type: "Card", children: [{ type: "Text", props: { text: summary } }] }],
    });
  }

  const sources = (report.sources ?? []).filter((s) => s.trim().length > 0);
  if (sources.length > 0) {
    children.push({
      type: "Section",
      props: { title: "출처" },
      children: [
        {
          type: "List",
          children: sources.map((src, i) => ({
            type: "ListItem",
            id: `src-${i}`,
            props: { title: src.trim() },
          })),
        },
      ],
    });
  }

  return { type: "Screen", children };
}

function statusIcon(status?: string): string {
  switch ((status ?? "").toLowerCase()) {
    case "done":
    case "completed":
    case "complete":
      return "✓";
    case "doing":
    case "in_progress":
    case "active":
      return "▸";
    case "todo":
    case "pending":
      return "○";
    default:
      return "•";
  }
}

function coerceReport(obj: Record<string, unknown>): AutonomousReport {
  const out: AutonomousReport = {};
  if (typeof obj.title === "string") out.title = obj.title;
  if (typeof obj.summary === "string") out.summary = obj.summary;
  if (Array.isArray(obj.plan)) out.plan = obj.plan.map(coercePlanStep).filter((s): s is PlanStep => s !== undefined);
  if (Array.isArray(obj.sources)) {
    out.sources = obj.sources.filter((s): s is string => typeof s === "string");
  }
  return out;
}

function coercePlanStep(raw: unknown): PlanStep | undefined {
  if (typeof raw === "string") return { text: raw };
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    const text =
      typeof o.text === "string" ? o.text : typeof o.step === "string" ? o.step : undefined;
    if (text === undefined) return undefined;
    return { text, status: typeof o.status === "string" ? o.status : undefined };
  }
  return undefined;
}

/** Find the last top-level {...} block in the text and JSON.parse it. */
function extractLastJsonObject(text: string): Record<string, unknown> | undefined {
  const end = text.lastIndexOf("}");
  if (end === -1) return undefined;
  // Walk back to the matching opening brace by depth counting.
  let depth = 0;
  for (let i = end; i >= 0; i--) {
    const ch = text[i];
    if (ch === "}") depth++;
    else if (ch === "{") {
      depth--;
      if (depth === 0) {
        try {
          const parsed: unknown = JSON.parse(text.slice(i, end + 1));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
          }
        } catch {
          return undefined;
        }
        return undefined;
      }
    }
  }
  return undefined;
}

/** Remove a trailing ```json ...``` / {...} block so prose can be used as summary. */
function stripJsonTail(text: string): string {
  let s = text;
  s = s.replace(/```(?:json)?\s*[\s\S]*?```\s*$/i, "").trim();
  const end = s.lastIndexOf("}");
  const start = s.lastIndexOf("{");
  if (start !== -1 && end === s.length - 1 && start < end) {
    s = s.slice(0, start).trim();
  }
  return s;
}
