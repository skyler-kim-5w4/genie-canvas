import { createContext, useContext, useMemo, type ReactElement, type ReactNode } from "react";
import type { ComponentType, UIAction, UINode } from "@anr/protocol";

/**
 * Every vocabulary component receives the raw node, its already-rendered
 * children, and an `onAction` dispatcher the renderer wires up for events.
 */
export interface ComponentProps {
  node: UINode;
  children: ReactNode;
  /** payload lets interactive components (e.g. Sketch) attach runtime data to the action */
  onAction: (action: UIAction, payload?: Record<string, unknown>) => void;
}
export type Component = (props: ComponentProps) => ReactElement | null;
export type ComponentRegistry = Partial<Record<ComponentType, Component>>;

function str(node: UINode, key: string, fallback = ""): string {
  const v = node.props?.[key];
  return typeof v === "string" ? v : fallback;
}

/**
 * Form values collector. A Screen provides a mutable store; input components
 * write their value into it (keyed by node id / name / label), and a Button
 * sends the whole map as the action payload — so a canvas of Fields + a Button
 * becomes a working form with no extra wiring.
 */
interface FormStore {
  values: Record<string, unknown>;
}
const FormContext = createContext<FormStore | null>(null);

function fieldKey(node: UINode): string {
  return node.id || str(node, "name") || str(node, "label");
}
/** Register a field's initial value once, then return its key. */
function useField(node: UINode, initial: unknown): { form: FormStore | null; key: string } {
  const form = useContext(FormContext);
  const key = fieldKey(node);
  if (form && key && !(key in form.values)) form.values[key] = initial;
  return { form, key };
}

const press =
  (onAction: (a: UIAction) => void, node: UINode) =>
  () => {
    const a = node.actions?.onPress;
    if (a) onAction(a);
  };

interface CalEventProp {
  id?: string;
  title?: string;
  start?: number; // epoch ms
}

function pickMonth(
  props: UINode["props"],
  events: CalEventProp[],
): { year: number; month: number } {
  if (typeof props?.year === "number" && typeof props?.month === "number") {
    return { year: props.year, month: props.month };
  }
  const first = events.find((e) => typeof e.start === "number");
  const base = first ? new Date(first.start as number) : new Date();
  return { year: base.getFullYear(), month: base.getMonth() };
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function MonthGrid({
  year,
  month,
  events,
}: {
  year: number;
  month: number;
  events: CalEventProp[];
}): ReactElement {
  const startPad = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const byDay = new Map<number, string[]>();
  for (const e of events) {
    if (typeof e.start !== "number") continue;
    const d = new Date(e.start);
    if (d.getFullYear() === year && d.getMonth() === month) {
      const arr = byDay.get(d.getDate()) ?? [];
      arr.push(e.title ?? "(제목 없음)");
      byDay.set(d.getDate(), arr);
    }
  }

  const cells: (number | null)[] = [];
  for (let i = 0; i < startPad; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);

  const today = new Date();
  const isToday = (d: number) =>
    today.getFullYear() === year && today.getMonth() === month && today.getDate() === d;
  const monthName = new Date(year, month, 1).toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
  });

  return (
    <div className="ds-calendar">
      <div className="ds-cal-title">{monthName}</div>
      <div className="ds-cal-grid ds-cal-head">
        {WEEKDAYS.map((w) => (
          <div key={w} className="ds-cal-weekday">
            {w}
          </div>
        ))}
      </div>
      <div className="ds-cal-grid">
        {cells.map((d, i) => {
          const evs = d !== null ? byDay.get(d) ?? [] : [];
          return (
            <div
              key={i}
              className={`ds-cal-cell${d === null ? " empty" : ""}${
                d !== null && isToday(d) ? " today" : ""
              }`}
            >
              {d !== null && <span className="ds-cal-day">{d}</span>}
              {evs.slice(0, 3).map((title, j) => (
                <span key={j} className="ds-cal-event" title={title}>
                  {title}
                </span>
              ))}
              {evs.length > 3 && <span className="ds-cal-more">+{evs.length - 3}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const PALETTE = ["#6ea8fe", "#5ad19a", "#e5c07b", "#e06c8b", "#a78bfa", "#56c2e6"];

/**
 * Render only the <svg>…</svg> from model-generated markup, stripped of scripts,
 * event handlers, javascript: urls, and foreignObject. The SVG comes from our
 * own LLM, but we sanitize as defense-in-depth before injecting it.
 */
function sanitizeSvg(raw: string): string {
  if (!raw) return "";
  const start = raw.indexOf("<svg");
  const end = raw.lastIndexOf("</svg>");
  if (start === -1 || end === -1) return "";
  let svg = raw.slice(start, end + 6);
  svg = svg.replace(/<script[\s\S]*?<\/script>/gi, "");
  svg = svg.replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "");
  svg = svg.replace(/\son\w+\s*=\s*"[^"]*"/gi, "");
  svg = svg.replace(/\son\w+\s*=\s*'[^']*'/gi, "");
  svg = svg.replace(/javascript:/gi, "");
  return svg;
}

interface ChartDatum {
  label?: string;
  value?: number;
}

function ChartView({
  node,
  onAction,
}: {
  node: UINode;
  onAction: (a: UIAction) => void;
}): ReactElement {
  const kind = str(node, "kind", "bar");
  const title = str(node, "title");
  const data: ChartDatum[] = Array.isArray(node.props?.data)
    ? (node.props.data as ChartDatum[]).filter((d) => typeof d?.value === "number")
    : [];
  const W = 320;
  const H = 180;
  const pad = 28;
  const max = Math.max(...data.map((d) => d.value ?? 0), 1);

  let body: ReactElement;
  if (data.length === 0) {
    body = <div className="ds-chart-empty">데이터가 없습니다.</div>;
  } else if (kind === "pie") {
    const total = data.reduce((s, d) => s + (d.value ?? 0), 0) || 1;
    let a0 = -Math.PI / 2;
    const cx = 90;
    const cy = 90;
    const r = 78;
    body = (
      <svg viewBox="0 0 320 180" className="ds-chart-svg" role="img">
        {data.map((d, i) => {
          const frac = (d.value ?? 0) / total;
          const a1 = a0 + frac * Math.PI * 2;
          const large = frac > 0.5 ? 1 : 0;
          const x0 = cx + r * Math.cos(a0);
          const y0 = cy + r * Math.sin(a0);
          const x1 = cx + r * Math.cos(a1);
          const y1 = cy + r * Math.sin(a1);
          a0 = a1;
          return (
            <path
              key={i}
              d={`M${cx} ${cy} L${x0} ${y0} A${r} ${r} 0 ${large} 1 ${x1} ${y1} Z`}
              fill={PALETTE[i % PALETTE.length]}
            />
          );
        })}
        {data.map((d, i) => (
          <g key={`l${i}`} transform={`translate(190 ${24 + i * 22})`}>
            <rect width="12" height="12" rx="2" fill={PALETTE[i % PALETTE.length]} />
            <text x="18" y="11" className="ds-chart-legend">
              {d.label ?? ""} ({d.value})
            </text>
          </g>
        ))}
      </svg>
    );
  } else if (kind === "line") {
    const pts = data
      .map((d, i) => {
        const x = pad + ((W - pad * 2) * i) / Math.max(data.length - 1, 1);
        const y = H - pad - ((H - pad * 2) * (d.value ?? 0)) / max;
        return `${x},${y}`;
      })
      .join(" ");
    body = (
      <svg viewBox="0 0 320 180" className="ds-chart-svg" role="img">
        <polyline points={pts} fill="none" stroke={PALETTE[0]} strokeWidth="2.5" />
        {data.map((d, i) => {
          const x = pad + ((W - pad * 2) * i) / Math.max(data.length - 1, 1);
          const y = H - pad - ((H - pad * 2) * (d.value ?? 0)) / max;
          return <circle key={i} cx={x} cy={y} r="3" fill={PALETTE[0]} />;
        })}
        {data.map((d, i) => (
          <text
            key={`t${i}`}
            x={pad + ((W - pad * 2) * i) / Math.max(data.length - 1, 1)}
            y={H - 8}
            className="ds-chart-axis"
            textAnchor="middle"
          >
            {d.label ?? ""}
          </text>
        ))}
      </svg>
    );
  } else {
    const n = data.length;
    const bw = ((W - pad * 2) / n) * 0.6;
    body = (
      <svg viewBox="0 0 320 180" className="ds-chart-svg" role="img">
        {data.map((d, i) => {
          const cxp = pad + ((W - pad * 2) * (i + 0.5)) / n;
          const h = ((H - pad * 2) * (d.value ?? 0)) / max;
          return (
            <g key={i}>
              <rect
                x={cxp - bw / 2}
                y={H - pad - h}
                width={bw}
                height={h}
                rx="3"
                fill={PALETTE[i % PALETTE.length]}
              />
              <text x={cxp} y={H - 8} className="ds-chart-axis" textAnchor="middle">
                {d.label ?? ""}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }

  return (
    <div className="ds-chart" onClick={press(onAction, node)}>
      {title && <div className="ds-chart-title">{title}</div>}
      {body}
    </div>
  );
}

export const components: ComponentRegistry = {
  // ---- layout ----
  Screen: ({ children }) => {
    const store = useMemo<FormStore>(() => ({ values: {} }), []);
    return (
      <FormContext.Provider value={store}>
        <div className="ds-screen">{children}</div>
      </FormContext.Provider>
    );
  },
  Stack: ({ children }) => <div className="ds-stack">{children}</div>,
  Row: ({ children }) => <div className="ds-row">{children}</div>,
  Grid: ({ node, children }) => (
    <div
      className="ds-grid"
      style={{
        gridTemplateColumns: `repeat(${
          typeof node.props?.columns === "number" ? node.props.columns : 3
        }, 1fr)`,
      }}
    >
      {children}
    </div>
  ),
  Spacer: () => <div className="ds-spacer" />,
  Divider: () => <hr className="ds-divider" />,

  // ---- display ----
  Heading: ({ node }) => <h2 className="ds-heading">{str(node, "text")}</h2>,
  Text: ({ node }) => <p className="ds-text">{str(node, "text")}</p>,
  Badge: ({ node }) => <span className="ds-badge">{str(node, "text")}</span>,
  Image: ({ node }) => (
    <img className="ds-image" src={str(node, "src")} alt={str(node, "alt")} />
  ),
  Icon: ({ node }) => <span className="ds-icon">{str(node, "name", "•")}</span>,
  Avatar: ({ node }) => (
    <span className="ds-avatar">{str(node, "initials", "?")}</span>
  ),

  // ---- container ----
  Card: ({ node, children, onAction }) => (
    <div className="ds-card" onClick={press(onAction, node)}>
      {children}
    </div>
  ),
  Section: ({ node, children }) => (
    <section className="ds-section">
      {node.props?.title ? (
        <h3 className="ds-section-title">{str(node, "title")}</h3>
      ) : null}
      {children}
    </section>
  ),
  Tabs: ({ children }) => <div className="ds-tabs">{children}</div>,
  Modal: ({ node, children }) => (
    <div className="ds-modal-backdrop">
      <div className="ds-modal">
        {node.props?.title ? (
          <h3 className="ds-modal-title">{str(node, "title")}</h3>
        ) : null}
        {children}
      </div>
    </div>
  ),

  // ---- collection ----
  List: ({ children }) => <ul className="ds-list">{children}</ul>,
  ListItem: ({ node, children, onAction }) => (
    <li className="ds-list-item" onClick={press(onAction, node)}>
      {node.props?.title ? (
        <span className="ds-list-item-title">{str(node, "title")}</span>
      ) : null}
      {children}
    </li>
  ),
  Table: ({ children }) => (
    <table className="ds-table">
      <tbody>{children}</tbody>
    </table>
  ),

  // ---- domain views ----
  CalendarView: ({ node }) => {
    const events = Array.isArray(node.props?.events)
      ? (node.props.events as CalEventProp[])
      : [];
    const { year, month } = pickMonth(node.props, events);
    return <MonthGrid year={year} month={month} events={events} />;
  },
  Gallery: ({ children }) => <div className="ds-gallery">{children}</div>,
  Chart: ({ node, onAction }) => <ChartView node={node} onAction={onAction} />,
  Diagram: ({ node }) => {
    const svg = sanitizeSvg(str(node, "svg"));
    if (!svg) return <div className="ds-diagram ds-diagram-empty">도형 없음</div>;
    return <div className="ds-diagram" role="img" dangerouslySetInnerHTML={{ __html: svg }} />;
  },

  // ---- input ----
  Field: ({ node, children }) => (
    <label className="ds-field">
      {node.props?.label ? (
        <span className="ds-field-label">{str(node, "label")}</span>
      ) : null}
      {children}
    </label>
  ),
  TextInput: ({ node }) => {
    const { form, key } = useField(node, str(node, "value"));
    return (
      <input
        className="ds-input"
        type={str(node, "type", "text")}
        placeholder={str(node, "placeholder")}
        defaultValue={str(node, "value")}
        autoComplete={str(node, "type") === "password" ? "new-password" : "off"}
        onChange={(e) => {
          if (form && key) form.values[key] = e.target.value;
        }}
      />
    );
  },
  TextArea: ({ node }) => {
    const { form, key } = useField(node, str(node, "value"));
    return (
      <textarea
        className="ds-textarea"
        placeholder={str(node, "placeholder")}
        defaultValue={str(node, "value")}
        onChange={(e) => {
          if (form && key) form.values[key] = e.target.value;
        }}
      />
    );
  },
  Checkbox: ({ node }) => {
    const initial = node.props?.checked === true;
    const { form, key } = useField(node, initial);
    return (
      <input
        className="ds-checkbox"
        type="checkbox"
        defaultChecked={initial}
        onChange={(e) => {
          if (form && key) form.values[key] = e.target.checked;
        }}
      />
    );
  },
  Select: ({ node }) => {
    const options = Array.isArray(node.props?.options)
      ? (node.props.options as unknown[])
      : [];
    const initial = str(node, "value") || (options[0] !== undefined ? String(options[0]) : "");
    const { form, key } = useField(node, initial);
    return (
      <select
        className="ds-select"
        defaultValue={initial || undefined}
        onChange={(e) => {
          if (form && key) form.values[key] = e.target.value;
        }}
      >
        {options.map((o, i) => (
          <option key={i}>{String(o)}</option>
        ))}
      </select>
    );
  },
  DatePicker: ({ node }) => {
    const { form, key } = useField(node, str(node, "value"));
    return (
      <input
        className="ds-datepicker"
        type="date"
        defaultValue={str(node, "value")}
        onChange={(e) => {
          if (form && key) form.values[key] = e.target.value;
        }}
      />
    );
  },
  Button: ({ node, onAction }) => {
    const form = useContext(FormContext);
    return (
      <button
        className="ds-button"
        onClick={() => {
          const a = node.actions?.onPress;
          if (a) onAction(a, form ? { ...form.values } : undefined);
        }}
      >
        {str(node, "label", "Button")}
      </button>
    );
  },
};

export function getComponent(type: ComponentType): Component | undefined {
  return components[type];
}

export type { ReactNode };
