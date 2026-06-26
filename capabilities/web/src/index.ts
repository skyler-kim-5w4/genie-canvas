import { z } from "zod";
import {
  assertManifest,
  type CapabilityManifest,
  type RuntimeCapability,
  type UISpec,
} from "@anr/protocol";
import { searchWeb, fetchPage, type SearchResult } from "./fetcher.js";

const SearchInput = z.object({
  query: z.string().describe("what to search the web for"),
  count: z.number().int().min(1).max(10).optional().describe("max results (default 5)"),
});
const FetchInput = z.object({
  url: z.string().describe("absolute http(s) URL of the page to read"),
});
const ResultSchema = z.object({ title: z.string(), url: z.string(), snippet: z.string() });
const SearchOutput = z.object({ query: z.string(), results: z.array(ResultSchema) });

function resultsOf(data: unknown): { query: string; results: SearchResult[] } {
  if (data && typeof data === "object" && "results" in data) {
    const d = data as { query?: string; results?: unknown };
    if (Array.isArray(d.results))
      return { query: d.query ?? "", results: d.results as SearchResult[] };
  }
  return { query: "", results: [] };
}

function searchResultsSpec(data: unknown): UISpec {
  const { query, results } = resultsOf(data);
  if (results.length === 0) {
    return {
      type: "Screen",
      children: [
        { type: "Heading", props: { text: "웹 검색" } },
        { type: "Text", props: { text: query ? `'${query}'에 대한 결과가 없습니다.` : "검색 결과가 없습니다." } },
      ],
    };
  }
  return {
    type: "Screen",
    children: [
      { type: "Heading", props: { text: `웹 검색: ${query} (${results.length})` } },
      {
        type: "Stack",
        children: results.map((r) => ({
          type: "Card" as const,
          id: r.url,
          children: [
            { type: "Heading" as const, props: { text: r.title } },
            ...(r.snippet ? [{ type: "Text" as const, props: { text: r.snippet } }] : []),
            { type: "Badge" as const, props: { text: r.url } },
          ],
          actions: { onPress: { kind: "navigate" as const, to: r.url } },
        })),
      },
    ],
  };
}

export const webManifest: CapabilityManifest = assertManifest({
  name: "web",
  displayName: "Web",
  tools: [
    {
      name: "web.search",
      description:
        "Search the live web for current information (news, weather, prices, facts). Returns titles, snippets, and links.",
      input: SearchInput,
      output: SearchOutput,
      sideEffect: "read",
    },
    {
      name: "web.fetch",
      description: "Fetch a specific web page by URL and return its readable text.",
      input: FetchInput,
      output: z.object({ url: z.string(), title: z.string(), text: z.string() }),
      sideEffect: "read",
    },
  ],
  resources: [
    { name: "web.lastSearch", description: "The most recent web search results.", schema: SearchOutput },
  ],
  templates: [
    {
      id: "web.results",
      intentHints: ["search", "검색", "news", "뉴스", "weather", "날씨", "latest", "최신", "web", "인터넷", "찾아"],
      build: searchResultsSpec,
    },
  ],
});

export function createWebCapability(): RuntimeCapability {
  // keep the most recent search so the template can render after the tool runs
  let last: { query: string; results: SearchResult[] } = { query: "", results: [] };
  return {
    manifest: webManifest,
    async execute(tool, raw) {
      if (tool === "web.search") {
        const { query, count } = SearchInput.parse(raw);
        const results = await searchWeb(query, count ?? 5);
        last = { query, results };
        return { query, results };
      }
      if (tool === "web.fetch") {
        const { url } = FetchInput.parse(raw);
        return fetchPage(url);
      }
      throw new Error(`unknown tool: ${tool}`);
    },
    async readResource(name) {
      if (name === "web.lastSearch") return last;
      throw new Error(`unknown resource: ${name}`);
    },
  };
}
