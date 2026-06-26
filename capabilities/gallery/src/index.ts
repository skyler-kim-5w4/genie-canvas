import { z } from "zod";
import {
  assertManifest,
  type CapabilityManifest,
  type RuntimeCapability,
  type UISpec,
} from "@anr/protocol";

export const ImageSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  tags: z.array(z.string()).default([]),
  createdAt: z.number(),
});
export type Image = z.infer<typeof ImageSchema>;

const ListInput = z.object({});
const GetInput = z.object({ id: z.string() });
const SearchInput = z.object({ query: z.string().describe("Match in title or tags") });
const TagInput = z.object({ id: z.string(), tags: z.array(z.string()) });
const ImageList = z.object({ images: z.array(ImageSchema) });

function imagesOf(data: unknown): Image[] {
  if (data && typeof data === "object" && "images" in data) {
    const i = (data as { images: unknown }).images;
    if (Array.isArray(i)) return i as Image[];
  }
  return [];
}

function gridSpec(data: unknown): UISpec {
  const images = imagesOf(data);
  if (images.length === 0) {
    return {
      type: "Screen",
      children: [
        { type: "Heading", props: { text: "Gallery" } },
        { type: "Text", props: { text: "No images." } },
      ],
    };
  }
  return {
    type: "Screen",
    children: [
      { type: "Heading", props: { text: `Gallery (${images.length})` } },
      {
        type: "Gallery",
        children: images.map((img) => ({
          type: "Image" as const,
          id: img.id,
          props: { src: img.url, alt: img.title },
          actions: {
            onPress: { kind: "tool" as const, tool: "gallery.get", args: { id: img.id }, view: "gallery.detail" },
          },
        })),
      },
    ],
  };
}

function oneImage(data: unknown): Image | undefined {
  if (data && typeof data === "object" && "url" in data && "id" in data) return data as Image;
  return imagesOf(data)[0];
}

function imageDetailSpec(data: unknown): UISpec {
  const img = oneImage(data);
  return {
    type: "Screen",
    children: img
      ? [
          {
            type: "Row",
            children: [
              {
                type: "Button",
                props: { label: "← 갤러리" },
                actions: { onPress: { kind: "tool", tool: "gallery.list", args: {}, view: "gallery.grid" } },
              },
            ],
          },
          { type: "Heading", props: { text: img.title } },
          { type: "Image", props: { src: img.url, alt: img.title } },
          ...(img.tags.length > 0
            ? [{ type: "Row" as const, children: img.tags.map((t) => ({ type: "Badge" as const, props: { text: t } })) }]
            : []),
        ]
      : [{ type: "Heading", props: { text: "이미지를 찾을 수 없습니다" } }],
  };
}

export const galleryManifest: CapabilityManifest = assertManifest({
  name: "gallery",
  displayName: "Gallery",
  tools: [
    { name: "gallery.list", description: "List all images.", input: ListInput, output: ImageList, sideEffect: "read" },
    { name: "gallery.get", description: "Get one image by id.", input: GetInput, output: ImageSchema, sideEffect: "read" },
    {
      name: "gallery.search",
      description: "Search images whose title or tags match the query.",
      input: SearchInput,
      output: ImageList,
      sideEffect: "read",
    },
    { name: "gallery.tag", description: "Add tags to an image.", input: TagInput, output: ImageSchema, sideEffect: "write" },
  ],
  resources: [{ name: "gallery.images", description: "All images.", schema: ImageList }],
  templates: [
    { id: "gallery.grid", intentHints: ["gallery", "photo", "image", "picture", "사진", "갤러리"], build: gridSpec },
    { id: "gallery.detail", intentHints: [], build: imageDetailSpec },
  ],
});

export function createGalleryCapability(seed?: Image[]): RuntimeCapability {
  const store = new Map<string, Image>();
  for (const img of seed ?? defaultSeed()) store.set(img.id, img);
  const all = () => [...store.values()].sort((a, b) => b.createdAt - a.createdAt);

  return {
    manifest: galleryManifest,
    async execute(tool, raw) {
      switch (tool) {
        case "gallery.list":
          ListInput.parse(raw);
          return { images: all() };
        case "gallery.get": {
          const { id } = GetInput.parse(raw);
          const img = store.get(id);
          if (!img) throw new Error(`image not found: ${id}`);
          return img;
        }
        case "gallery.search": {
          const { query } = SearchInput.parse(raw);
          const q = query.toLowerCase();
          return {
            images: all().filter(
              (i) => i.title.toLowerCase().includes(q) || i.tags.some((t) => t.toLowerCase().includes(q)),
            ),
          };
        }
        case "gallery.tag": {
          const a = TagInput.parse(raw);
          const img = store.get(a.id);
          if (!img) throw new Error(`image not found: ${a.id}`);
          const u: Image = { ...img, tags: [...new Set([...img.tags, ...a.tags])] };
          store.set(u.id, u);
          return u;
        }
        default:
          throw new Error(`unknown tool: ${tool}`);
      }
    },
    async readResource(name) {
      if (name === "gallery.images") return { images: all() };
      throw new Error(`unknown resource: ${name}`);
    },
  };
}

function defaultSeed(): Image[] {
  const now = Date.now();
  const mk = (n: number, title: string, tags: string[]): Image => ({
    id: `img_seed_${n}`,
    title,
    url: `https://picsum.photos/seed/anr${n}/400/300`,
    tags,
    createdAt: now - n * 3600_000,
  });
  return [
    mk(1, "Mountain", ["nature", "landscape"]),
    mk(2, "City", ["urban", "night"]),
    mk(3, "Beach", ["nature", "summer"]),
    mk(4, "Forest", ["nature", "green"]),
  ];
}
