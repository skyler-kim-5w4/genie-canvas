import { describe, it, expect } from "vitest";
import { UISpecSchema } from "@anr/protocol";
import { htmlToText, parseDuckDuckGoHtml } from "../src/fetcher.js";
import { webManifest } from "../src/index.js";

describe("htmlToText", () => {
  it("strips tags/scripts and decodes entities", () => {
    const t = htmlToText(`<style>x{}</style><p>Hello&nbsp;<b>World</b> &amp; more</p><script>bad()</script>`);
    expect(t).toContain("Hello World");
    expect(t).toContain("& more");
    expect(t).not.toContain("bad()");
  });
});

describe("parseDuckDuckGoHtml", () => {
  const sample = `
    <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa&rut=x">First Result</a>
    <a class="result__snippet" href="x">Snippet one here</a>
    <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fb">Second Result</a>
    <a class="result__snippet" href="y">Snippet two</a>
  `;
  it("extracts titles, decoded urls, and snippets", () => {
    const r = parseDuckDuckGoHtml(sample, 5);
    expect(r.length).toBe(2);
    expect(r[0]).toMatchObject({ title: "First Result", url: "https://example.com/a", snippet: "Snippet one here" });
    expect(r[1]?.url).toBe("https://example.org/b");
  });
  it("respects the count cap", () => {
    expect(parseDuckDuckGoHtml(sample, 1).length).toBe(1);
  });
});

describe("web.results template", () => {
  it("builds a valid UISpec from results and from empty", () => {
    const tpl = webManifest.templates![0]!;
    expect(UISpecSchema.safeParse(tpl.build({ query: "q", results: [] })).success).toBe(true);
    const spec = tpl.build({ query: "weather", results: [{ title: "T", url: "https://x.com", snippet: "s" }] });
    expect(UISpecSchema.safeParse(spec).success).toBe(true);
    expect(JSON.stringify(spec)).toContain("https://x.com");
  });
});
