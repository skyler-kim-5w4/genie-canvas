import { describe, it, expect } from "vitest";
import { UISpecSchema } from "@anr/protocol";
import { createGalleryCapability, galleryManifest } from "../src/index.js";

describe("gallery capability", () => {
  it("lists seeded images, searches by tag, and tags", async () => {
    const cap = createGalleryCapability();
    const all = (await cap.execute("gallery.list", {})) as { images: { id: string }[] };
    expect(all.images.length).toBeGreaterThan(0);

    const nature = (await cap.execute("gallery.search", { query: "nature" })) as { images: unknown[] };
    expect(nature.images.length).toBeGreaterThan(0);

    const first = all.images[0]!.id;
    const tagged = (await cap.execute("gallery.tag", { id: first, tags: ["favorite"] })) as { tags: string[] };
    expect(tagged.tags).toContain("favorite");
  });

  it("grid template builds a valid UISpec", async () => {
    const cap = createGalleryCapability();
    const data = await cap.readResource("gallery.images");
    const tpl = galleryManifest.templates!.find((t) => t.id === "gallery.grid")!;
    expect(UISpecSchema.safeParse(tpl.build(data)).success).toBe(true);
  });

  it("get + detail template open a single image with its tags", async () => {
    const cap = createGalleryCapability();
    const all = (await cap.execute("gallery.list", {})) as { images: { id: string }[] };
    const img = await cap.execute("gallery.get", { id: all.images[0]!.id });
    const detail = galleryManifest.templates!.find((t) => t.id === "gallery.detail")!;
    const spec = detail.build(img);
    expect(UISpecSchema.safeParse(spec).success).toBe(true);
    expect(JSON.stringify(spec)).toContain("Image");
  });
});
