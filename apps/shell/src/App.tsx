import { useEffect, useRef, useState } from "react";
import type {
  PendingAction,
  RefineResult,
  TurnResult,
  UIAction,
  UINode,
  UISpec,
} from "@anr/protocol";
import { renderUISpec } from "@anr/renderer";
import { api, apiBase, setApiBase } from "./api";

const sessionId = `s_${Math.random().toString(36).slice(2)}`;

// Mirror of the backend router (packages/agent/src/autonomous.ts isLocalIntent):
// local-data ops + trivial greetings stay on the fast path; everything else goes
// to OpenClaw. The shell uses this to show the "OpenClaw 작동중" state.
const LOCAL_SIGNALS = [
  /할\s*일|투두|todo|태스크|일정\s*(추가|등록|삭제|수정|완료|보여|확인|목록)/i,
  /캘린더|달력|이번\s*달\s*일정|내\s*일정|월간|주간\s*일정/i,
  /노트|캔버스|메모장|초기\s*설정|설정\s*화면|계정\s*연결/i,
  /갤러리|사진첩|내\s*사진|이미지\s*목록/i,
  /기억해|기억하고|기억나|기억해줘|remember|메모리|잊어/i,
];
const TRIVIAL_INTENT =
  /^((안녕|하이+|헬로|반가|고마|고맙|감사|좋아|알겠|아니)[가-힣]*|(네|응|예|굿|ㅇㅋ|오케이)|(hi|hello|hey|thanks?|thank you|ok(ay)?|yes|no|good)|👍)[.!?~\s]*$/i;
function isLocalIntent(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (/^\s*(\/deep|\/agent|심층:|에이전트:)/i.test(t)) return false;
  if (TRIVIAL_INTENT.test(t)) return true;
  return LOCAL_SIGNALS.some((re) => re.test(t));
}

export function App() {
  const [spec, setSpec] = useState<UISpec | null>(null);
  const [history, setHistory] = useState<UISpec[]>([]);
  const [note, setNote] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [seq, setSeq] = useState(0);
  const [confirm, setConfirm] = useState<PendingAction | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  // id of the canvas currently open, so Refine edits are saved back to it
  const [canvasId, setCanvasId] = useState<string | null>(null);
  // OpenClaw deep-agent: is it available, and is it working on the current turn?
  // Default optimistic (true) so a flaky/slow /health probe on mobile never
  // permanently hides the indicator — only an explicit "not configured" turns it off.
  const [openclawAvailable, setOpenclawAvailable] = useState(true);
  const [openclawWorking, setOpenclawWorking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const baseRef = useRef<HTMLInputElement>(null);

  // bump a key whenever the spec changes so the canvas animates the diff
  useEffect(() => {
    setSeq((s) => s + 1);
  }, [spec]);

  // every new response starts collapsed (one line)
  useEffect(() => {
    setNoteOpen(false);
  }, [note]);

  function loadHome() {
    api("/api/home")
      .then((r) => r.json() as Promise<TurnResult>)
      .then((t) => {
        if (t.ui) setSpec(t.ui);
        setNote(t.speech ?? "");
        setCanvasId(null);
      })
      .catch(() => {
        setNote("백엔드에 연결하지 못했어요. 우측 하단 ⚙︎에서 서버 주소를 설정하세요.");
        if (apiBase() === "") setShowSettings(true);
      });
  }

  useEffect(loadHome, []);

  // OpenClaw counts as available for the indicator whenever it's configured
  // (object present in /health), even if a probe is momentarily flaky. Only an
  // explicit "not configured" (null) turns the indicator off.
  useEffect(() => {
    api("/health")
      .then((r) => r.json() as Promise<{ openclaw?: unknown }>)
      .then((h) => setOpenclawAvailable(h.openclaw != null))
      .catch(() => {
        /* probe failed → keep the optimistic default so the badge still shows */
      });
  }, []);

  function saveSettings() {
    const url = baseRef.current?.value ?? "";
    setApiBase(url);
    setShowSettings(false);
    setSpec(null);
    setNote("서버 주소를 저장했어요. 불러오는 중…");
    loadHome();
  }

  function pushHistory(s: UISpec | null) {
    if (s) setHistory((h) => [...h, s]);
  }

  async function doTurn(text: string) {
    const heavy = openclawAvailable && !isLocalIntent(text);
    setBusy(true);
    setOpenclawWorking(heavy);
    setNote(heavy ? "🦞 OpenClaw 에이전트가 작업 중…" : "Thinking…");
    pushHistory(spec);
    try {
      const res = await api("/api/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: { kind: "text", text }, sessionId }),
      });
      const t = (await res.json()) as TurnResult;
      if (t.confirm) setConfirm(t.confirm);
      if (t.ui) setSpec(t.ui);
      setNote(t.speech ?? "Done.");
      setCanvasId(t.canvasId ?? null);
    } catch {
      setNote("Something went wrong handling that intent.");
    } finally {
      setBusy(false);
      setOpenclawWorking(false);
    }
  }

  async function resolveConfirm(approve: boolean) {
    setBusy(true);
    setConfirm(null);
    try {
      const res = await api(approve ? "/api/confirm" : "/api/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId }),
      });
      const t = (await res.json()) as TurnResult;
      if (t.ui) setSpec(t.ui);
      setNote(t.speech ?? (approve ? "완료." : "취소됨."));
    } catch {
      setNote("확인 처리 중 오류가 발생했어요.");
    } finally {
      setBusy(false);
    }
  }

  async function doRefine(command: string) {
    if (!spec) {
      setNote("Nothing to refine yet — create a screen first.");
      return;
    }
    setBusy(true);
    setNote("Refining…");
    pushHistory(spec);
    try {
      const res = await api("/api/refine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current: spec, command }),
      });
      const r = (await res.json()) as RefineResult;
      setSpec(r.next);
      // Always persist a refined canvas: update the open one, or create a new
      // canvas when this screen wasn't linked to one yet (e.g. cached/templated).
      const savedId = await persistCanvas(r.next, canvasId);
      if (savedId) {
        setCanvasId(savedId);
        setNote(r.note ? `${r.note} · 캔버스에 저장됨` : "캔버스에 저장됨");
      } else {
        setNote(r.note ? `${r.note} · 저장 실패` : "수정했지만 저장하지 못했어요.");
      }
    } catch {
      setNote("Couldn't refine that.");
    } finally {
      setBusy(false);
    }
  }

  // Persist a (refined) canvas spec. Updates the given id, or creates a new
  // canvas. Returns the canvas id, or null if saving failed.
  async function persistCanvas(
    next: UISpec,
    existingId: string | null,
  ): Promise<string | null> {
    const title =
      (typeof next.children?.find((c) => c.type === "Heading")?.props?.text === "string"
        ? (next.children.find((c) => c.type === "Heading")!.props!.text as string)
        : "수정된 캔버스"
      )
        .trim()
        .slice(0, 50) || "수정된 캔버스";
    try {
      const res = await api("/api/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          existingId
            ? { tool: "notes.update", args: { id: existingId, spec: next }, sessionId }
            : { tool: "notes.create", args: { title, spec: next }, sessionId },
        ),
      });
      const t = (await res.json()) as TurnResult;
      return existingId ?? t.canvasId ?? null;
    } catch {
      return null;
    }
  }

  function undo() {
    setHistory((h) => {
      if (h.length === 0) return h;
      const prev = h[h.length - 1]!;
      setSpec(prev);
      setNote("Reverted.");
      return h.slice(0, -1);
    });
  }

  // Direct UI interaction (e.g. tapping a list item, saving a sketch) — no LLM.
  async function doAction(
    action: Extract<UIAction, { kind: "tool" }>,
    payload?: Record<string, unknown>,
  ) {
    setBusy(true);
    pushHistory(spec);
    try {
      const res = await api("/api/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tool: action.tool,
          // explicit action args win over form-collected payload, so a button
          // with its own args (e.g. 🗑 delete {service}) isn't clobbered by
          // empty form fields on the same screen.
          args: { ...(payload ?? {}), ...(action.args ?? {}) },
          view: action.view,
          sessionId,
        }),
      });
      const t = (await res.json()) as TurnResult;
      if (t.confirm) setConfirm(t.confirm);
      if (t.ui) setSpec(t.ui);
      if (t.speech) setNote(t.speech);
      setCanvasId(t.canvasId ?? null);
    } catch {
      setNote("작업을 처리하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  function onAction(
    action: UIAction,
    _node: UINode,
    payload?: Record<string, unknown>,
  ) {
    if (action.kind === "refine") void doRefine(action.command);
    else if (action.kind === "tool") void doAction(action, payload);
    else setNote(`navigate → ${action.to}`);
  }

  function submit(kind: "turn" | "refine") {
    const text = inputRef.current?.value.trim();
    if (!text || busy) return;
    if (inputRef.current) inputRef.current.value = "";
    if (kind === "turn") void doTurn(text);
    else void doRefine(text);
  }

  return (
    <div className="shell-root">
      <main className="shell-canvas">
        {spec ? (
          <div key={seq} className="canvas-fade">
            {renderUISpec(spec, { onAction })}
          </div>
        ) : (
          <p className="shell-dim">Say what you want below to begin.</p>
        )}
      </main>

      {confirm && (
        <div className="confirm-backdrop">
          <div className="confirm-modal">
            <h3 className="confirm-title">⚠️ 실행 확인</h3>
            <p className="confirm-body">
              <code>{confirm.tool}</code> ({confirm.sideEffect}) 작업을 실행할까요?
              <br />
              {confirm.label}
            </p>
            <div className="confirm-actions">
              <button
                className="confirm-cancel"
                type="button"
                onClick={() => void resolveConfirm(false)}
                disabled={busy}
              >
                취소
              </button>
              <button
                className="confirm-ok"
                type="button"
                onClick={() => void resolveConfirm(true)}
                disabled={busy}
              >
                실행
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className={`shell-commandbar${openclawWorking ? " openclaw-working" : ""}`}>
        {openclawWorking && (
          <div className="openclaw-status" role="status">
            <span className="openclaw-dot" />
            🦞 OpenClaw 에이전트 작동 중…
          </div>
        )}
        {note && (
          <button
            type="button"
            className={`shell-note ${noteOpen ? "open" : "collapsed"}`}
            onClick={() => setNoteOpen((o) => !o)}
            aria-expanded={noteOpen}
            title={noteOpen ? "접기" : "전체 보기"}
          >
            <span className="shell-note-chevron">{noteOpen ? "▾" : "▸"}</span>
            <span className="shell-note-text">
              {busy ? "⏳ " : ""}
              {note}
            </span>
          </button>
        )}
        <form
          className="shell-input-row"
          onSubmit={(e) => {
            e.preventDefault();
            submit("turn");
          }}
        >
          <span className="shell-input-wrap">
            <input
              ref={inputRef}
              name="command"
              className="shell-input"
              placeholder="Say or type what you want…"
              autoComplete="off"
              disabled={busy}
            />
          </span>
          <button className="shell-send" type="submit" disabled={busy}>
            Send
          </button>
          <button
            className="shell-secondary"
            type="button"
            onClick={() => submit("refine")}
            disabled={busy || !spec}
            title="Modify the current screen"
          >
            Refine
          </button>
          <button
            className="shell-secondary"
            type="button"
            onClick={undo}
            disabled={busy || history.length === 0}
            title="Undo last change"
          >
            Undo
          </button>
          <button
            className="shell-secondary"
            type="button"
            onClick={() => {
              setHistory((h) => (spec ? [...h, spec] : h));
              loadHome();
            }}
            disabled={busy}
            title="캔버스 목록 (홈)"
          >
            🏠
          </button>
          <button
            className="shell-secondary"
            type="button"
            onClick={() => setShowSettings(true)}
            title="서버 주소 설정"
          >
            ⚙︎
          </button>
        </form>
      </footer>

      {showSettings && (
        <div className="confirm-backdrop">
          <div className="confirm-modal">
            <h3 className="confirm-title">⚙︎ 백엔드 서버 주소</h3>
            <p className="confirm-body">
              맥북에서 실행 중인 orchestrator의 주소를 입력하세요. 같은 와이파이면
              <code> http://맥IP:8787</code>, 외부면 Cloudflare 터널 URL
              (<code>https://…trycloudflare.com</code>)을 넣으면 됩니다. 비워두면 로컬(개발)용입니다.
            </p>
            <input
              ref={baseRef}
              className="shell-input"
              defaultValue={apiBase()}
              placeholder="https://your-tunnel.trycloudflare.com"
              autoComplete="off"
              style={{ width: "100%", marginTop: 4 }}
            />
            <div className="confirm-actions">
              <button className="confirm-cancel" type="button" onClick={() => setShowSettings(false)}>
                닫기
              </button>
              <button className="confirm-ok" type="button" onClick={saveSettings} style={{ background: "linear-gradient(135deg, var(--ds-accent), var(--ds-accent-2))", color: "#fff" }}>
                저장
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
