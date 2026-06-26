export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

/** Strip tags/scripts and decode common entities into readable plain text. */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|br|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

function decodeDdgHref(href: string): string {
  const m = href.match(/[?&]uddg=([^&]+)/);
  if (m?.[1]) {
    try {
      return decodeURIComponent(m[1]);
    } catch {
      /* fall through */
    }
  }
  return href.startsWith("//") ? `https:${href}` : href;
}

/** Best-effort parse of DuckDuckGo's HTML results page. */
export function parseDuckDuckGoHtml(html: string, count: number): SearchResult[] {
  const out: SearchResult[] = [];
  const linkRe =
    /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRe =
    /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;

  const snippets: string[] = [];
  let s: RegExpExecArray | null;
  while ((s = snippetRe.exec(html)) !== null) snippets.push(htmlToText(s[1] ?? ""));

  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = linkRe.exec(html)) !== null && out.length < count) {
    out.push({
      title: htmlToText(m[2] ?? "").trim() || "(untitled)",
      url: decodeDdgHref(m[1] ?? ""),
      snippet: snippets[i] ?? "",
    });
    i++;
  }
  return out;
}

/** Search the web. Uses Tavily if TAVILY_API_KEY is set, else DuckDuckGo HTML. */
export async function searchWeb(
  query: string,
  count: number,
  env: Record<string, string | undefined> = process.env,
): Promise<SearchResult[]> {
  const tavily = env.TAVILY_API_KEY;
  if (tavily) {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: tavily, query, max_results: count }),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        results?: { title?: string; url?: string; content?: string }[];
      };
      return (data.results ?? []).slice(0, count).map((r) => ({
        title: r.title ?? "(untitled)",
        url: r.url ?? "",
        snippet: r.content ?? "",
      }));
    }
    // fall through to DDG on Tavily error
  }

  const res = await fetch(
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
    { headers: { "User-Agent": UA } },
  );
  const html = await res.text();
  return parseDuckDuckGoHtml(html, count);
}

export interface FetchedPage {
  url: string;
  title: string;
  text: string;
}

/** Fetch a page and return its readable text (truncated). */
export async function fetchPage(url: string, maxChars = 4000): Promise<FetchedPage> {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  const html = await res.text();
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? htmlToText(titleMatch[1] ?? "") : url;
  const text = htmlToText(html).slice(0, maxChars);
  return { url, title, text };
}
