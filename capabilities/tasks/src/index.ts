import { z } from "zod";
import {
  assertManifest,
  type CapabilityManifest,
  type RuntimeCapability,
  type UISpec,
} from "@anr/protocol";

export const TaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  done: z.boolean().default(false),
  due: z.number().nullable().default(null), // epoch ms, or null
  createdAt: z.number(),
});
export type Task = z.infer<typeof TaskSchema>;

const AddInput = z.object({
  title: z.string().describe("What to do"),
  due: z.string().optional().describe("Due date/time as ISO 8601, optional"),
});
const IdInput = z.object({ id: z.string() });
const UpdateInput = z.object({
  id: z.string(),
  title: z.string().optional(),
  done: z.boolean().optional(),
  due: z.string().optional(),
});
const QueryInput = z.object({
  onlyOpen: z.boolean().optional().describe("Only tasks not yet done"),
  dueWithinDays: z
    .number()
    .optional()
    .describe("Only tasks due within this many days from now"),
});
const TaskList = z.object({ tasks: z.array(TaskSchema) });

function tasksOf(data: unknown): Task[] {
  if (data && typeof data === "object" && "tasks" in data) {
    const t = (data as { tasks: unknown }).tasks;
    if (Array.isArray(t)) return t as Task[];
  }
  return Array.isArray(data) ? (data as Task[]) : [];
}

function fmtDue(due: number | null): string {
  if (due == null) return "";
  const d = new Date(due);
  return ` · ${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function tasksListSpec(data: unknown): UISpec {
  const tasks = tasksOf(data);
  if (tasks.length === 0) {
    return {
      type: "Screen",
      children: [
        { type: "Heading", props: { text: "Tasks" } },
        { type: "Text", props: { text: "No tasks yet." } },
      ],
    };
  }
  return {
    type: "Screen",
    children: [
      { type: "Heading", props: { text: `Tasks (${tasks.length})` } },
      {
        type: "List",
        children: tasks.map((t) => ({
          type: "ListItem" as const,
          id: t.id,
          props: { title: `${t.done ? "✓ " : "○ "}${t.title}${fmtDue(t.due)}` },
          actions: {
            onPress: { kind: "tool" as const, tool: "tasks.get", args: { id: t.id }, view: "tasks.detail" },
          },
        })),
      },
    ],
  };
}

function oneTask(data: unknown): Task | undefined {
  if (data && typeof data === "object" && "title" in data && "id" in data) return data as Task;
  return tasksOf(data)[0];
}

function taskDetailSpec(data: unknown): UISpec {
  const t = oneTask(data);
  if (!t) return { type: "Screen", children: [{ type: "Heading", props: { text: "할 일을 찾을 수 없습니다" } }] };
  const children: UISpec[] = [
    {
      type: "Row",
      children: [
        {
          type: "Button",
          props: { label: "← 목록" },
          actions: { onPress: { kind: "tool", tool: "tasks.query", args: {}, view: "tasks.list" } },
        },
      ],
    },
    { type: "Heading", props: { text: t.title } },
    { type: "Text", props: { text: `상태: ${t.done ? "완료 ✓" : "미완료"}` } },
    ...(t.due != null ? [{ type: "Text" as const, props: { text: `마감:${fmtDue(t.due)}` } }] : []),
  ];
  if (!t.done) {
    children.push({
      type: "Button",
      props: { label: "완료로 표시" },
      actions: { onPress: { kind: "tool", tool: "tasks.complete", args: { id: t.id }, view: "tasks.detail" } },
    });
  }
  return { type: "Screen", children };
}

export const tasksManifest: CapabilityManifest = assertManifest({
  name: "tasks",
  displayName: "Tasks",
  tools: [
    {
      name: "tasks.add",
      description: "Add a task with a title and optional due date.",
      input: AddInput,
      output: TaskSchema,
      sideEffect: "write",
    },
    {
      name: "tasks.complete",
      description: "Mark a task done by id.",
      input: IdInput,
      output: TaskSchema,
      sideEffect: "write",
    },
    {
      name: "tasks.update",
      description: "Update a task's title, done state, or due date by id.",
      input: UpdateInput,
      output: TaskSchema,
      sideEffect: "write",
    },
    {
      name: "tasks.delete",
      description: "Delete a task by id.",
      input: IdInput,
      output: z.object({ id: z.string(), deleted: z.boolean() }),
      sideEffect: "destructive",
    },
    {
      name: "tasks.query",
      description:
        "List tasks. Use onlyOpen to get unfinished tasks, dueWithinDays to scope by due date (e.g. 7 for this week).",
      input: QueryInput,
      output: TaskList,
      sideEffect: "read",
    },
    {
      name: "tasks.get",
      description: "Get a single task by id (to open/view it).",
      input: IdInput,
      output: TaskSchema,
      sideEffect: "read",
    },
  ],
  resources: [
    { name: "tasks.all", description: "All tasks, newest first.", schema: TaskList },
    { name: "tasks.today", description: "Open tasks due today.", schema: TaskList },
  ],
  templates: [
    { id: "tasks.list", intentHints: ["task", "todo", "to-do", "my tasks", "할 일"], build: tasksListSpec },
    { id: "tasks.detail", intentHints: [], build: taskDetailSpec },
  ],
});

let counter = 0;
const newId = () => `task_${Date.now().toString(36)}_${++counter}`;

export function createTasksCapability(seed?: Task[]): RuntimeCapability {
  const store = new Map<string, Task>();
  const initial =
    seed ??
    defaultSeed();
  for (const t of initial) store.set(t.id, t);

  const all = () => [...store.values()].sort((a, b) => b.createdAt - a.createdAt);

  return {
    manifest: tasksManifest,
    async execute(tool, raw) {
      switch (tool) {
        case "tasks.add": {
          const a = AddInput.parse(raw);
          const t: Task = {
            id: newId(),
            title: a.title,
            done: false,
            due: a.due ? Date.parse(a.due) || null : null,
            createdAt: Date.now(),
          };
          store.set(t.id, t);
          return t;
        }
        case "tasks.complete": {
          const { id } = IdInput.parse(raw);
          const t = store.get(id);
          if (!t) throw new Error(`task not found: ${id}`);
          const u = { ...t, done: true };
          store.set(id, u);
          return u;
        }
        case "tasks.get": {
          const { id } = IdInput.parse(raw);
          const t = store.get(id);
          if (!t) throw new Error(`task not found: ${id}`);
          return t;
        }
        case "tasks.update": {
          const a = UpdateInput.parse(raw);
          const t = store.get(a.id);
          if (!t) throw new Error(`task not found: ${a.id}`);
          const u: Task = {
            ...t,
            title: a.title ?? t.title,
            done: a.done ?? t.done,
            due: a.due ? Date.parse(a.due) || t.due : t.due,
          };
          store.set(u.id, u);
          return u;
        }
        case "tasks.delete": {
          const { id } = IdInput.parse(raw);
          return { id, deleted: store.delete(id) };
        }
        case "tasks.query": {
          const a = QueryInput.parse(raw);
          let list = all();
          if (a.onlyOpen) list = list.filter((t) => !t.done);
          if (a.dueWithinDays != null) {
            const cutoff = Date.now() + a.dueWithinDays * 86400_000;
            list = list.filter((t) => t.due != null && t.due <= cutoff);
          }
          return { tasks: list };
        }
        default:
          throw new Error(`unknown tool: ${tool}`);
      }
    },
    async readResource(name) {
      if (name === "tasks.all") return { tasks: all() };
      if (name === "tasks.today") {
        const end = new Date();
        end.setHours(23, 59, 59, 999);
        return {
          tasks: all().filter((t) => !t.done && t.due != null && t.due <= end.getTime()),
        };
      }
      throw new Error(`unknown resource: ${name}`);
    },
  };
}

function defaultSeed(): Task[] {
  const now = Date.now();
  const day = 86400_000;
  return [
    { id: "task_seed_1", title: "디자인 리뷰 정리", done: false, due: now + 2 * day, createdAt: now - 3 * day },
    { id: "task_seed_2", title: "주간 보고서 작성", done: false, due: now + 4 * day, createdAt: now - 2 * day },
    { id: "task_seed_3", title: "팀 회식 예약", done: false, due: now + 6 * day, createdAt: now - day },
  ];
}
