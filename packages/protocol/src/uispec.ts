import { z } from "zod";

/**
 * Fixed component vocabulary. Generative UI and templates MUST only emit these
 * types. Anything outside this list is structurally rejected (guided decoding)
 * and safely ignored by the renderer.
 */
export const COMPONENT_TYPES = [
  // layout
  "Screen",
  "Stack",
  "Row",
  "Grid",
  "Spacer",
  "Divider",
  // display
  "Heading",
  "Text",
  "Badge",
  "Image",
  "Icon",
  "Avatar",
  // container
  "Card",
  "Section",
  "Tabs",
  "Modal",
  // collection
  "List",
  "ListItem",
  "Table",
  // domain views
  "CalendarView",
  "Gallery",
  "Chart",
  "Diagram",
  // input
  "Field",
  "TextInput",
  "TextArea",
  "Checkbox",
  "Select",
  "DatePicker",
  "Button",
] as const;

export const ComponentTypeSchema = z.enum(COMPONENT_TYPES);
export type ComponentType = z.infer<typeof ComponentTypeSchema>;

export const UIEventSchema = z.enum(["onPress", "onSubmit", "onChange"]);
export type UIEvent = z.infer<typeof UIEventSchema>;

export const UIActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("tool"),
    tool: z.string(),
    args: z.record(z.string(), z.unknown()).optional(),
    /** optional template id to render the tool's result with (e.g. "notes.detail") */
    view: z.string().optional(),
  }),
  z.object({
    kind: z.literal("refine"),
    command: z.string(),
  }),
  z.object({
    kind: z.literal("navigate"),
    to: z.string(),
  }),
]);
export type UIAction = z.infer<typeof UIActionSchema>;

export interface UINode {
  type: ComponentType;
  id?: string;
  props?: Record<string, unknown>;
  children?: UINode[];
  actions?: Partial<Record<UIEvent, UIAction>>;
}

export const UINodeSchema: z.ZodType<UINode> = z.lazy(() =>
  z.object({
    type: ComponentTypeSchema,
    id: z.string().optional(),
    props: z.record(z.string(), z.unknown()).optional(),
    children: z.array(UINodeSchema).optional(),
    actions: z
      .object({
        onPress: UIActionSchema.optional(),
        onSubmit: UIActionSchema.optional(),
        onChange: UIActionSchema.optional(),
      })
      .partial()
      .optional(),
  }),
);

/** The root is typically a "Screen" node. */
export const UISpecSchema = UINodeSchema;
export type UISpec = UINode;
