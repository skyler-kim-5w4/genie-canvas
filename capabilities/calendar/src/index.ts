import { z } from "zod";
import {
  assertManifest,
  type CapabilityManifest,
  type RuntimeCapability,
  type UISpec,
} from "@anr/protocol";

export const EventSchema = z.object({
  id: z.string(),
  title: z.string(),
  start: z.number(), // epoch ms
  end: z.number().nullable().default(null),
  createdAt: z.number(),
});
export type CalEvent = z.infer<typeof EventSchema>;

const CreateInput = z.object({
  title: z.string(),
  start: z.string().describe("Start as ISO 8601 date-time"),
  end: z.string().optional().describe("End as ISO 8601, optional"),
});
const UpdateInput = z.object({
  id: z.string(),
  title: z.string().optional(),
  start: z.string().optional(),
  end: z.string().optional(),
});
const IdInput = z.object({ id: z.string() });
const QueryInput = z.object({
  start: z.string().optional().describe("Range start ISO 8601"),
  end: z.string().optional().describe("Range end ISO 8601"),
});
const EventList = z.object({ events: z.array(EventSchema) });

function eventsOf(data: unknown): CalEvent[] {
  if (data && typeof data === "object" && "events" in data) {
    const e = (data as { events: unknown }).events;
    if (Array.isArray(e)) return e as CalEvent[];
  }
  return [];
}

function fmt(ts: number): string {
  const d = new Date(ts);
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function viewSwitch(active: "agenda" | "month"): UISpec {
  return {
    type: "Row",
    children: [
      {
        type: "Button",
        props: { label: active === "agenda" ? "● 일정" : "일정" },
        actions: { onPress: { kind: "tool", tool: "calendar.query", args: {}, view: "calendar.agenda" } },
      },
      {
        type: "Button",
        props: { label: active === "month" ? "● 달력" : "달력" },
        actions: { onPress: { kind: "tool", tool: "calendar.query", args: {}, view: "calendar.month" } },
      },
    ],
  };
}

function agendaSpec(data: unknown): UISpec {
  const events = [...eventsOf(data)].sort((a, b) => a.start - b.start);
  return {
    type: "Screen",
    children: [
      { type: "Heading", props: { text: `일정 (${events.length})` } },
      viewSwitch("agenda"),
      events.length === 0
        ? { type: "Text", props: { text: "등록된 일정이 없습니다." } }
        : {
            type: "Stack",
            children: events.map((e) => ({
              type: "Card" as const,
              id: e.id,
              children: [
                { type: "Heading" as const, props: { text: e.title } },
                { type: "Badge" as const, props: { text: fmt(e.start) } },
              ],
              actions: {
                onPress: { kind: "tool" as const, tool: "calendar.get", args: { id: e.id }, view: "calendar.detail" },
              },
            })),
          },
    ],
  };
}

function monthSpec(data: unknown): UISpec {
  const events = eventsOf(data);
  return {
    type: "Screen",
    children: [
      { type: "Heading", props: { text: "캘린더" } },
      viewSwitch("month"),
      {
        type: "CalendarView",
        props: { events: events.map((e) => ({ id: e.id, title: e.title, start: e.start })) },
      },
    ],
  };
}

function oneEvent(data: unknown): CalEvent | undefined {
  if (data && typeof data === "object" && "start" in data && "id" in data) return data as CalEvent;
  return eventsOf(data)[0];
}

function eventDetailSpec(data: unknown): UISpec {
  const e = oneEvent(data);
  return {
    type: "Screen",
    children: e
      ? [
          {
            type: "Row",
            children: [
              {
                type: "Button",
                props: { label: "← 일정" },
                actions: { onPress: { kind: "tool", tool: "calendar.query", args: {}, view: "calendar.agenda" } },
              },
            ],
          },
          { type: "Heading", props: { text: e.title } },
          { type: "Text", props: { text: `시작: ${fmt(e.start)}` } },
          ...(e.end ? [{ type: "Text" as const, props: { text: `종료: ${fmt(e.end)}` } }] : []),
        ]
      : [{ type: "Heading", props: { text: "일정을 찾을 수 없습니다" } }],
  };
}

export const calendarManifest: CapabilityManifest = assertManifest({
  name: "calendar",
  displayName: "Calendar",
  tools: [
    {
      name: "calendar.create",
      description: "Create a calendar event with a title and start (and optional end).",
      input: CreateInput,
      output: EventSchema,
      sideEffect: "write",
    },
    {
      name: "calendar.update",
      description: "Update an event's title/start/end by id.",
      input: UpdateInput,
      output: EventSchema,
      sideEffect: "write",
    },
    {
      name: "calendar.delete",
      description: "Delete an event by id.",
      input: IdInput,
      output: z.object({ id: z.string(), deleted: z.boolean() }),
      sideEffect: "destructive",
    },
    {
      name: "calendar.query",
      description: "List events, optionally within an ISO date-time range.",
      input: QueryInput,
      output: EventList,
      sideEffect: "read",
    },
    {
      name: "calendar.get",
      description: "Get a single event by id (to open/view it).",
      input: IdInput,
      output: EventSchema,
      sideEffect: "read",
    },
  ],
  resources: [{ name: "calendar.events", description: "All events.", schema: EventList }],
  templates: [
    { id: "calendar.agenda", intentHints: ["event", "schedule", "agenda", "일정", "아젠다"], build: agendaSpec },
    { id: "calendar.month", intentHints: ["calendar", "month", "달력", "월간", "캘린더", "monthly"], build: monthSpec },
    { id: "calendar.detail", intentHints: [], build: eventDetailSpec },
  ],
});

let counter = 0;
const newId = () => `evt_${Date.now().toString(36)}_${++counter}`;

export function createCalendarCapability(seed: CalEvent[] = []): RuntimeCapability {
  const store = new Map<string, CalEvent>();
  for (const e of seed) store.set(e.id, e);
  const all = () => [...store.values()];

  return {
    manifest: calendarManifest,
    async execute(tool, raw) {
      switch (tool) {
        case "calendar.create": {
          const a = CreateInput.parse(raw);
          const start = Date.parse(a.start);
          if (Number.isNaN(start)) throw new Error(`invalid start: ${a.start}`);
          const e: CalEvent = {
            id: newId(),
            title: a.title,
            start,
            end: a.end ? Date.parse(a.end) || null : null,
            createdAt: Date.now(),
          };
          store.set(e.id, e);
          return e;
        }
        case "calendar.update": {
          const a = UpdateInput.parse(raw);
          const e = store.get(a.id);
          if (!e) throw new Error(`event not found: ${a.id}`);
          const u: CalEvent = {
            ...e,
            title: a.title ?? e.title,
            start: a.start ? Date.parse(a.start) || e.start : e.start,
            end: a.end ? Date.parse(a.end) || e.end : e.end,
          };
          store.set(u.id, u);
          return u;
        }
        case "calendar.delete": {
          const { id } = IdInput.parse(raw);
          return { id, deleted: store.delete(id) };
        }
        case "calendar.get": {
          const { id } = IdInput.parse(raw);
          const e = store.get(id);
          if (!e) throw new Error(`event not found: ${id}`);
          return e;
        }
        case "calendar.query": {
          const a = QueryInput.parse(raw);
          const s = a.start ? Date.parse(a.start) : -Infinity;
          const en = a.end ? Date.parse(a.end) : Infinity;
          return { events: all().filter((e) => e.start >= s && e.start <= en) };
        }
        default:
          throw new Error(`unknown tool: ${tool}`);
      }
    },
    async readResource(name) {
      if (name === "calendar.events") return { events: all() };
      throw new Error(`unknown resource: ${name}`);
    },
  };
}
