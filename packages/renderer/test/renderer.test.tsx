// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { UISpec } from "@anr/protocol";
import { renderUISpec } from "../src/index.js";

describe("renderUISpec", () => {
  it("renders a vocabulary tree to the DOM", () => {
    const spec: UISpec = {
      type: "Screen",
      children: [
        { type: "Heading", props: { text: "Notes" } },
        { type: "Text", props: { text: "hello world" } },
      ],
    };
    render(<>{renderUISpec(spec)}</>);
    expect(screen.getByText("Notes")).toBeTruthy();
    expect(screen.getByText("hello world")).toBeTruthy();
  });

  it("dispatches actions on press", () => {
    const onAction = vi.fn();
    const spec: UISpec = {
      type: "Button",
      props: { label: "Go" },
      actions: { onPress: { kind: "refine", command: "sort by title" } },
    };
    render(<>{renderUISpec(spec, { onAction })}</>);
    fireEvent.click(screen.getByText("Go"));
    expect(onAction).toHaveBeenCalledOnce();
    expect(onAction.mock.calls[0]?.[0]).toEqual({
      kind: "refine",
      command: "sort by title",
    });
  });

  it("threads a runtime payload from a component to the action handler", () => {
    const onAction = vi.fn();
    // a custom component that attaches dynamic data to the action (like Sketch saving)
    const registry = {
      Button: ({ node, onAction: emit }: any) => (
        <button
          onClick={() => emit(node.actions.onPress, { drawing: "data:png" })}
        >
          save
        </button>
      ),
    };
    const spec: UISpec = {
      type: "Button",
      actions: { onPress: { kind: "tool", tool: "notes.update", args: { id: "n1" } } },
    };
    render(<>{renderUISpec(spec, { onAction, registry: registry as any })}</>);
    fireEvent.click(screen.getByText("save"));
    expect(onAction.mock.calls[0]?.[2]).toEqual({ drawing: "data:png" });
  });

  it("renders a Diagram's SVG and strips scripts", () => {
    const spec: UISpec = {
      type: "Diagram",
      props: {
        svg: "<svg viewBox='0 0 100 100'><script>alert(1)</script><circle cx='50' cy='50' r='40'></circle></svg>",
      },
    };
    const { container } = render(<>{renderUISpec(spec)}</>);
    expect(container.querySelector("svg")).toBeTruthy();
    expect(container.querySelector("circle")).toBeTruthy();
    expect(container.querySelector("script")).toBeNull(); // sanitized
  });

  it("safely ignores unknown component types", () => {
    const onUnknown = vi.fn();
    const spec = {
      type: "Screen",
      children: [{ type: "Carousel" }, { type: "Text", props: { text: "ok" } }],
    } as unknown as UISpec;
    render(<>{renderUISpec(spec, { onUnknown })}</>);
    expect(onUnknown).toHaveBeenCalledWith("Carousel");
    expect(screen.getByText("ok")).toBeTruthy();
  });
});
