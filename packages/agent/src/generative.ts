import type { UINode, UISpec } from "@anr/protocol";

/** Normalize an intent into a cache key (lowercased, collapsed, de-punctuated). */
export function signature(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[\p{P}\p{S}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface CacheEntry {
  spec: UISpec;
  count: number;
  promoted: boolean;
}

/**
 * Caches generated UISpecs by intent signature. Frequently reused patterns are
 * served instantly (skipping the model) and, past a threshold, marked
 * "promoted" — the durable, template-like form of a generated screen.
 */
export class GenerativeUICache {
  private readonly entries = new Map<string, CacheEntry>();
  constructor(private readonly promoteThreshold = 3) {}

  lookup(sig: string): CacheEntry | undefined {
    return this.entries.get(sig);
  }

  /** Record a (re)use of a spec for a signature; returns the updated entry. */
  record(sig: string, spec: UISpec): CacheEntry {
    const existing = this.entries.get(sig);
    if (existing) {
      existing.count += 1;
      existing.spec = spec;
      if (existing.count >= this.promoteThreshold) existing.promoted = true;
      return existing;
    }
    const entry: CacheEntry = { spec, count: 1, promoted: false };
    this.entries.set(sig, entry);
    return entry;
  }

  /** Count a reuse without replacing the spec (cache hit path). */
  bump(sig: string): CacheEntry | undefined {
    const e = this.entries.get(sig);
    if (!e) return undefined;
    e.count += 1;
    if (e.count >= this.promoteThreshold) e.promoted = true;
    return e;
  }

  promotedSignatures(): string[] {
    return [...this.entries.entries()]
      .filter(([, e]) => e.promoted)
      .map(([sig]) => sig);
  }

  size(): number {
    return this.entries.size;
  }
}

/** Intents that explicitly want a composed/novel screen rather than a template. */
const COMPOSE_HINTS =
  /dashboard|대시보드|overview|요약|한\s*화면|combine|together|함께|같이|calculator|계산기|timer|타이머|form|폼|차트|chart|그래프|graph|설명|explain|시각화|visuali|그려|그림|도식|diagram|개념|원리|구조|작동|순서도|flow\s*chart|도표|infographic/i;

export function wantsGenerative(intentText: string): boolean {
  return COMPOSE_HINTS.test(intentText);
}

/**
 * Deterministic last-resort renderer: turn any gathered tool data into a valid
 * UISpec using only the vocabulary. Guarantees a novel/generated capability
 * still shows *something* even when LLM generation fails — never an error.
 */
export function dataToUISpec(
  gathered: { tool: string; result: unknown }[],
): UISpec {
  const children: UINode[] = [{ type: "Heading", props: { text: "결과" } }];
  for (const g of gathered) {
    children.push({
      type: "Section",
      props: { title: g.tool },
      children: valueToNodes(g.result, 0),
    });
  }
  return { type: "Screen", children };
}

function valueToNodes(value: unknown, depth: number): UINode[] {
  if (depth > 3) return [{ type: "Text", props: { text: truncate(value) } }];
  if (value === null || value === undefined)
    return [{ type: "Text", props: { text: "—" } }];

  if (Array.isArray(value)) {
    if (value.length === 0) return [{ type: "Text", props: { text: "(없음)" } }];
    return [
      {
        type: "List",
        children: value.slice(0, 50).map((item, i) => ({
          type: "ListItem" as const,
          id: String(i),
          props: { title: shortLabel(item) },
          children:
            item && typeof item === "object"
              ? valueToNodes(item, depth + 1)
              : [],
        })),
      },
    ];
  }

  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).slice(0, 30);
    return entries.map(([k, v]) => {
      if (v !== null && typeof v === "object") {
        return {
          type: "Section" as const,
          props: { title: k },
          children: valueToNodes(v, depth + 1),
        };
      }
      return { type: "Text" as const, props: { text: `${k}: ${String(v)}` } };
    });
  }

  return [{ type: "Text", props: { text: String(value) } }];
}

function shortLabel(item: unknown): string {
  if (item && typeof item === "object") {
    const o = item as Record<string, unknown>;
    for (const key of ["title", "name", "label", "id", "text", "url"]) {
      if (typeof o[key] === "string") return o[key] as string;
    }
    return truncate(item);
  }
  return String(item);
}

function truncate(value: unknown, max = 120): string {
  const s = typeof value === "string" ? value : JSON.stringify(value);
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
