import { Fragment, type ReactElement, type ReactNode } from "react";
import type { UIAction, UINode, UISpec } from "@anr/protocol";
import {
  components as defaultComponents,
  type ComponentRegistry,
} from "@anr/design-system";

export type ActionHandler = (
  action: UIAction,
  node: UINode,
  payload?: Record<string, unknown>,
) => void;

export interface RenderOptions {
  onAction?: ActionHandler;
  registry?: ComponentRegistry;
  /** called when an unknown component type is encountered */
  onUnknown?: (type: string) => void;
}

/**
 * Render a UISpec into a React tree. Unknown component types (outside the fixed
 * vocabulary) are safely skipped with a warning — never thrown.
 */
export function renderUISpec(
  spec: UISpec | undefined,
  options: RenderOptions = {},
): ReactNode {
  if (!spec) return null;
  return renderNode(spec, options, "root");
}

function renderNode(
  node: UINode,
  options: RenderOptions,
  key: string,
): ReactElement | null {
  const registry = options.registry ?? defaultComponents;
  const Component = registry[node.type];

  if (!Component) {
    const warn =
      options.onUnknown ??
      ((t: string) =>
        console.warn(`[renderer] ignoring unknown component type: ${t}`));
    warn(node.type);
    return null;
  }

  const children: ReactNode = (node.children ?? []).map((child, i) => (
    <Fragment key={i}>{renderNode(child, options, `${key}.${i}`)}</Fragment>
  ));

  const onAction = (action: UIAction, payload?: Record<string, unknown>) =>
    options.onAction?.(action, node, payload);

  return (
    <Component key={key} node={node} onAction={onAction}>
      {children}
    </Component>
  );
}
