import { z } from "zod";
import {
  assertManifest,
  UISpecSchema,
  type CapabilityManifest,
  type RuntimeCapability,
  type UISpec,
  type UINode,
} from "@anr/protocol";

// ---------- data ----------
// A "canvas" item: a title + free text + an optional generated UISpec.

export const NoteSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string().default(""),
  /** optional generated UI saved onto this canvas */
  spec: UISpecSchema.nullable().default(null),
  /** pinned canvases (setup, credentials) always sort to the top of the list */
  pinned: z.boolean().default(false),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type Note = z.infer<typeof NoteSchema>;

// ---------- tool i/o schemas ----------

const CreateInput = z.object({
  title: z.string().describe("Short title of the canvas/note"),
  body: z.string().optional().describe("Body text"),
  // loose object on purpose: keeps the LLM-facing tool schema small. The agent
  // passes an already-validated UISpec here programmatically (not the LLM).
  spec: z.record(z.string(), z.unknown()).optional(),
});
const UpdateInput = z.object({
  id: z.string(),
  title: z.string().optional(),
  body: z.string().optional(),
  // loose object on purpose (keeps the LLM-facing schema small); set programmatically
  spec: z.record(z.string(), z.unknown()).optional(),
});
const DeleteInput = z.object({ id: z.string() });
const SearchInput = z.object({
  query: z.string().describe("Text to match in title or body"),
});
const NoteOutput = NoteSchema;
const NoteListOutput = z.object({ notes: z.array(NoteSchema) });

// ---------- template ----------

function asNotes(data: unknown): Note[] {
  if (Array.isArray(data)) return data as Note[];
  if (data && typeof data === "object" && "notes" in data) {
    const n = (data as { notes: unknown }).notes;
    if (Array.isArray(n)) return n as Note[];
  }
  return [];
}

function snippetOf(n: Note): string {
  if (n.body) return n.body.length > 40 ? `${n.body.slice(0, 40)}…` : n.body;
  if (n.spec) return "생성된 화면";
  return "비어 있음";
}

function noteItem(n: Note): UINode {
  // The credentials canvas opens a LIVE management view (saved accounts +
  // add/edit/delete), driven by the config capability, not a static spec.
  const onPress =
    n.id === "canvas_credentials"
      ? { kind: "tool" as const, tool: "config.listCredentials", args: {}, view: "config.credentials" }
      : {
          kind: "tool" as const,
          tool: "notes.get",
          args: { id: n.id },
          // saved generated UI opens in the canvas viewer; plain notes in detail
          view: n.spec ? "notes.canvas" : "notes.detail",
        };
  return {
    type: "ListItem",
    id: n.id,
    props: { title: n.pinned ? `📌 ${n.title}` : n.title },
    children: [{ type: "Text", props: { text: snippetOf(n) } }],
    actions: { onPress },
  };
}

function notesListSpec(data: unknown): UISpec {
  const notes = asNotes(data);
  const pinned = notes.filter((n) => n.pinned);
  const rest = notes.filter((n) => !n.pinned);

  const children: UINode[] = [
    { type: "Heading", props: { text: `Canvases (${rest.length})` } },
  ];
  // Pinned (setup / credentials) always shown first, in their own section.
  if (pinned.length > 0) {
    children.push({
      type: "Section",
      props: { title: "Pinned" },
      children: [{ type: "List", children: pinned.map(noteItem) }],
    });
  }
  if (rest.length > 0) {
    children.push({
      type: "Section",
      props: { title: pinned.length > 0 ? "My Canvases" : "" },
      children: [{ type: "List", children: rest.map(noteItem) }],
    });
  } else {
    children.push({
      type: "Text",
      props: { text: "No canvases yet. Ask me to make something!" },
    });
  }
  return { type: "Screen", children };
}

function oneNote(data: unknown): Note | undefined {
  // accept a bare note object, or the {notes:[...]} / array shapes
  if (data && typeof data === "object" && "title" in data && "id" in data) {
    return data as Note;
  }
  return asNotes(data)[0];
}

function noteDetailSpec(data: unknown): UISpec {
  const note = oneNote(data);
  if (!note) return { type: "Screen", children: [{ type: "Heading", props: { text: "Canvas not found" } }] };
  return {
    type: "Screen",
    children: [
      {
        type: "Row",
        children: [
          {
            type: "Button",
            props: { label: "← Back" },
            actions: { onPress: { kind: "tool", tool: "notes.search", args: { query: "" }, view: "notes.list" } },
          },
        ],
      },
      { type: "Heading", props: { text: note.title } },
      { type: "Text", props: { text: note.body || "(empty)" } },
    ],
  };
}

function canvasViewSpec(data: unknown): UISpec {
  const note = oneNote(data);
  if (!note || !note.spec) {
    return { type: "Screen", children: [{ type: "Heading", props: { text: "Canvas not found" } }] };
  }
  // toolbar (id-tagged so re-rendering an edited canvas never doubles it)
  const toolbar: UISpec = {
    type: "Row",
    id: "canvas-toolbar",
    children: [
      {
        type: "Button",
        props: { label: "← Back" },
        actions: { onPress: { kind: "tool", tool: "notes.search", args: { query: "" }, view: "notes.list" } },
      },
      {
        type: "Button",
        props: { label: "🗑 Delete" },
        actions: { onPress: { kind: "tool", tool: "notes.delete", args: { id: note.id }, view: "notes.list" } },
      },
    ],
  };
  const editHint: UISpec = {
    type: "Text",
    props: { text: "Type a command below and press Refine to edit this canvas (changes are saved)." },
  };
  const spec = note.spec;
  const inner = spec.type === "Screen" && Array.isArray(spec.children) ? spec.children : [spec];
  const hasToolbar = (inner[0] as UISpec | undefined)?.id === "canvas-toolbar";
  return hasToolbar
    ? { type: "Screen", children: inner }
    : { type: "Screen", children: [toolbar, editHint, ...inner] };
}

// ---------- manifest ----------

export const notesManifest: CapabilityManifest = assertManifest({
  name: "notes",
  displayName: "Canvas",
  tools: [
    {
      name: "notes.create",
      description: "Create a new canvas (note/page) with a title and optional body.",
      input: CreateInput,
      output: NoteOutput,
      sideEffect: "write",
    },
    {
      name: "notes.update",
      description: "Update an existing note's title and/or body by id.",
      input: UpdateInput,
      output: NoteOutput,
      sideEffect: "write",
    },
    {
      name: "notes.delete",
      description: "Delete a note by id.",
      input: DeleteInput,
      output: z.object({ id: z.string(), deleted: z.boolean() }),
      sideEffect: "destructive",
    },
    {
      name: "notes.search",
      description: "Search notes whose title or body contains the query.",
      input: SearchInput,
      output: NoteListOutput,
      sideEffect: "read",
    },
    {
      name: "notes.get",
      description: "Get a single note by id (to open/view it).",
      input: z.object({ id: z.string() }),
      output: NoteOutput,
      sideEffect: "read",
    },
  ],
  resources: [
    {
      name: "notes.all",
      description: "All notes, newest first.",
      schema: NoteListOutput,
    },
  ],
  templates: [
    {
      id: "notes.list",
      intentHints: ["list notes", "show notes", "my notes", "note", "canvas", "캔버스", "노트", "목록"],
      build: notesListSpec,
    },
    {
      id: "notes.canvas",
      intentHints: [],
      build: canvasViewSpec,
    },
    {
      id: "notes.detail",
      intentHints: ["open note", "note detail", "show this note"],
      build: noteDetailSpec,
    },
  ],
});

// ---------- pinned setup / credentials canvases ----------
// These two are seeded as pinned canvases. Their specs are working forms: the
// design-system FormContext collects field values (keyed by id) and the Save
// button submits them to the in-process `config` capability.

const SETUP_CANVAS_SPEC: UISpec = {
  type: "Screen",
  children: [
    { type: "Heading", props: { text: "Setup" } },
    { type: "Text", props: { text: "Basic settings for Genie Canvas. Change values and press Save." } },
    {
      type: "Section",
      props: { title: "General" },
      children: [
        {
          type: "Field",
          props: { label: "Language" },
          children: [{ type: "Select", id: "language", props: { options: ["English", "한국어"] } }],
        },
        {
          type: "Field",
          props: { label: "OpenClaw deep agent" },
          children: [{ type: "Select", id: "openclawEnabled", props: { options: ["Disabled", "Enabled"] } }],
        },
      ],
    },
    {
      type: "Button",
      props: { label: "Save" },
      actions: { onPress: { kind: "tool", tool: "config.saveSetup", view: "config.saved" } },
    },
    { type: "Text", props: { text: "ℹ️ All settings are stored locally on this device only." } },
  ],
};

const CREDENTIALS_CANVAS_SPEC: UISpec = {
  type: "Screen",
  children: [
    { type: "Heading", props: { text: "Connected Accounts" } },
    { type: "Text", props: { text: "Accounts for OpenClaw to use. Stored per service." } },
    {
      type: "Section",
      props: { title: "Account" },
      children: [
        {
          type: "Field",
          props: { label: "Service" },
          children: [{ type: "TextInput", id: "service", props: { placeholder: "e.g. telegram, gmail, github" } }],
        },
        {
          type: "Field",
          props: { label: "Username / Email / Phone" },
          children: [{ type: "TextInput", id: "username", props: { placeholder: "account id" } }],
        },
        {
          type: "Field",
          props: { label: "Password / Token" },
          children: [{ type: "TextInput", id: "password", props: { type: "password", placeholder: "●●●●●●" } }],
        },
      ],
    },
    {
      type: "Button",
      props: { label: "Save" },
      actions: { onPress: { kind: "tool", tool: "config.saveCredential", view: "config.saved" } },
    },
    { type: "Text", props: { text: "⚠️ Passwords/tokens are stored in plaintext in the local DB. Use with caution on shared devices." } },
  ],
};

/** The two pinned canvases seeded into every notes store. */
export function seedCanvases(): Note[] {
  return [
    { id: "canvas_setup", title: "Setup", body: "", spec: SETUP_CANVAS_SPEC, pinned: true, createdAt: 2, updatedAt: 2 },
    { id: "canvas_credentials", title: "Connected Accounts", body: "", spec: CREDENTIALS_CANVAS_SPEC, pinned: true, createdAt: 1, updatedAt: 1 },
  ];
}

// ---------- runtime (hardcoded, in-memory for Phase 1) ----------

let counter = 0;
function newId(): string {
  counter += 1;
  return `note_${Date.now().toString(36)}_${counter}`;
}

export function createNotesCapability(seed: Note[] = []): RuntimeCapability {
  const store = new Map<string, Note>();
  for (const n of seed) store.set(n.id, n);

  function all(): Note[] {
    // pinned first (setup/credentials), then newest-first within each group
    return [...store.values()].sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt,
    );
  }

  return {
    manifest: notesManifest,
    async execute(tool, rawArgs) {
      switch (tool) {
        case "notes.create": {
          const args = CreateInput.parse(rawArgs);
          const now = Date.now();
          const note: Note = {
            id: newId(),
            title: args.title,
            body: args.body ?? "",
            spec: (args.spec as UISpec | undefined) ?? null,
            pinned: false,
            createdAt: now,
            updatedAt: now,
          };
          store.set(note.id, note);
          return note;
        }
        case "notes.update": {
          const args = UpdateInput.parse(rawArgs);
          const existing = store.get(args.id);
          if (!existing) throw new Error(`note not found: ${args.id}`);
          const updated: Note = {
            ...existing,
            title: args.title ?? existing.title,
            body: args.body ?? existing.body,
            spec: (args.spec as UISpec | undefined) ?? existing.spec,
            updatedAt: Date.now(),
          };
          store.set(updated.id, updated);
          return updated;
        }
        case "notes.delete": {
          const args = DeleteInput.parse(rawArgs);
          const deleted = store.delete(args.id);
          return { id: args.id, deleted };
        }
        case "notes.get": {
          const { id } = z.object({ id: z.string() }).parse(rawArgs);
          const note = store.get(id);
          if (!note) throw new Error(`note not found: ${id}`);
          return note;
        }
        case "notes.search": {
          const { query } = SearchInput.parse(rawArgs);
          const q = query.toLowerCase();
          return {
            notes: all().filter(
              (n) =>
                n.title.toLowerCase().includes(q) ||
                n.body.toLowerCase().includes(q),
            ),
          };
        }
        default:
          throw new Error(`unknown tool: ${tool}`);
      }
    },
    async readResource(name) {
      if (name === "notes.all") return { notes: all() };
      throw new Error(`unknown resource: ${name}`);
    },
  };
}
