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

// ---------------------------------------------------------------------------
// Language
// ---------------------------------------------------------------------------

type Lang = "en" | "ko";
const LANG_KEY = "gc_lang";

function getSavedLang(): Lang | null {
  try {
    const v = localStorage.getItem(LANG_KEY);
    return v === "en" || v === "ko" ? v : null;
  } catch {
    return null;
  }
}
function saveLang(lang: Lang): void {
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    /* noop */
  }
}

interface Translations {
  placeholder: string; send: string; refine: string; undo: string;
  homeTitle: string; settingsTitle: string; thinking: string;
  openclawWorking: string; empty: string; backendError: string;
  confirmTitle: string; confirmBody: string; cancel: string; run: string;
  close: string; save: string; settingsHeading: string; settingsBody: string;
  settingsPlaceholder: string; settingsSaved: string; refineSaved: string;
  refineSaveFailed: string; refineError: string; actionError: string;
  genericError: string; undoLabel: string; editedCanvas: string;
  langHeading: string; langSub: string; langEn: string; langKo: string;
}

const UI: Record<Lang, Translations> = {
  en: {
    placeholder: "Say or type what you want…",
    send: "Send",
    refine: "Refine",
    undo: "Undo",
    homeTitle: "Canvas list (home)",
    settingsTitle: "Server settings",
    thinking: "Thinking…",
    openclawWorking: "🦞 OpenClaw agent working…",
    empty: "Say what you want below to begin.",
    backendError: "Could not reach the backend. Use ⚙︎ (bottom right) to set the server URL.",
    confirmTitle: "⚠️ Confirm action",
    confirmBody: "Run {tool} ({sideEffect})?",
    cancel: "Cancel",
    run: "Run",
    close: "Close",
    save: "Save",
    settingsHeading: "⚙︎ Backend server URL",
    settingsBody:
      "Paste the URL of the orchestrator running on your computer. " +
      "Same Wi-Fi: http://YOUR_IP:8787. " +
      "Remote: use a Cloudflare tunnel URL (https://….trycloudflare.com). " +
      "Leave blank for local dev mode.",
    settingsPlaceholder: "https://your-tunnel.trycloudflare.com",
    settingsSaved: "Server URL saved. Loading…",
    refineSaved: "canvas saved",
    refineSaveFailed: "edited but could not save",
    refineError: "Couldn't refine that.",
    actionError: "Could not process that action.",
    genericError: "Something went wrong.",
    undoLabel: "Reverted.",
    editedCanvas: "Edited canvas",
    langHeading: "Choose your language",
    langSub: "You can change this later in the Setup canvas.",
    langEn: "English",
    langKo: "한국어",
  },
  ko: {
    placeholder: "원하는 것을 입력하세요…",
    send: "전송",
    refine: "수정",
    undo: "되돌리기",
    homeTitle: "캔버스 목록 (홈)",
    settingsTitle: "서버 주소 설정",
    thinking: "생각하는 중…",
    openclawWorking: "🦞 OpenClaw 에이전트 작동 중…",
    empty: "아래에 원하는 것을 입력하면 시작됩니다.",
    backendError: "백엔드에 연결하지 못했어요. 우측 하단 ⚙︎에서 서버 주소를 설정하세요.",
    confirmTitle: "⚠️ 실행 확인",
    confirmBody: "{tool} ({sideEffect}) 작업을 실행할까요?",
    cancel: "취소",
    run: "실행",
    close: "닫기",
    save: "저장",
    settingsHeading: "⚙︎ 백엔드 서버 주소",
    settingsBody:
      "맥북에서 실행 중인 orchestrator의 주소를 입력하세요. " +
      "같은 와이파이면 http://맥IP:8787, " +
      "외부면 Cloudflare 터널 URL(https://…trycloudflare.com)을 넣으면 됩니다. " +
      "비워두면 로컬(개발)용입니다.",
    settingsPlaceholder: "https://your-tunnel.trycloudflare.com",
    settingsSaved: "서버 주소를 저장했어요. 불러오는 중…",
    refineSaved: "캔버스에 저장됨",
    refineSaveFailed: "수정했지만 저장하지 못했어요.",
    refineError: "수정하지 못했어요.",
    actionError: "작업을 처리하지 못했어요.",
    genericError: "처리 중 오류가 발생했어요.",
    undoLabel: "되돌렸어요.",
    editedCanvas: "수정된 캔버스",
    langHeading: "언어를 선택하세요",
    langSub: "나중에 Setup 캔버스에서 변경할 수 있습니다.",
    langEn: "English",
    langKo: "한국어",
  },
};

// ---------------------------------------------------------------------------
// OpenClaw routing mirror (matches packages/agent/src/autonomous.ts)
// ---------------------------------------------------------------------------

const LOCAL_SIGNALS = [
  /할\s*일|투두|todo|태스크|task|일정\s*(추가|등록|삭제|수정|완료|보여|확인|목록)/i,
  /캘린더|달력|이번\s*달\s*일정|내\s*일정|월간|주간\s*일정|calendar/i,
  /노트|캔버스|메모장|초기\s*설정|설정\s*화면|계정\s*연결|note|canvas/i,
  /갤러리|사진첩|내\s*사진|이미지\s*목록|gallery/i,
  /기억해|기억하고|기억나|기억해줘|remember|메모리|잊어|forget/i,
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

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function App() {
  const [spec, setSpec] = useState<UISpec | null>(null);
  const [history, setHistory] = useState<UISpec[]>([]);
  const [note, setNote] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [seq, setSeq] = useState(0);
  const [confirm, setConfirm] = useState<PendingAction | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [canvasId, setCanvasId] = useState<string | null>(null);
  const [openclawAvailable, setOpenclawAvailable] = useState(true);
  const [openclawWorking, setOpenclawWorking] = useState(false);

  // Language: null = first launch (show picker), otherwise persisted.
  const [lang, setLang] = useState<Lang | null>(getSavedLang);

  const inputRef = useRef<HTMLInputElement>(null);
  const baseRef = useRef<HTMLInputElement>(null);

  // Current translations (fallback to English while picker is showing)
  const t = UI[lang ?? "en"];

  useEffect(() => { setSeq((s) => s + 1); }, [spec]);
  useEffect(() => { setNoteOpen(false); }, [note]);

  function chooseLang(chosen: Lang) {
    saveLang(chosen);
    setLang(chosen);
  }

  function loadHome() {
    const currentLang = lang ?? "en";
    api(`/api/home?lang=${currentLang}`)
      .then((r) => r.json() as Promise<TurnResult>)
      .then((turn) => {
        if (turn.ui) setSpec(turn.ui);
        setNote(turn.speech ?? "");
        setCanvasId(null);
      })
      .catch(() => {
        setNote(t.backendError);
        if (apiBase() === "") setShowSettings(true);
      });
  }

  // Run loadHome once language is set (either from localStorage or after picker).
  useEffect(() => {
    if (lang !== null) loadHome();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);

  useEffect(() => {
    api("/health")
      .then((r) => r.json() as Promise<{ openclaw?: unknown }>)
      .then((h) => setOpenclawAvailable(h.openclaw != null))
      .catch(() => { /* keep optimistic default */ });
  }, []);

  function saveSettings() {
    const url = baseRef.current?.value ?? "";
    setApiBase(url);
    setShowSettings(false);
    setSpec(null);
    setNote(t.settingsSaved);
    loadHome();
  }

  function pushHistory(s: UISpec | null) {
    if (s) setHistory((h) => [...h, s]);
  }

  async function doTurn(text: string) {
    const heavy = openclawAvailable && !isLocalIntent(text);
    setBusy(true);
    setOpenclawWorking(heavy);
    setNote(heavy ? t.openclawWorking : t.thinking);
    pushHistory(spec);
    try {
      const res = await api("/api/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: { kind: "text", text }, sessionId, lang: lang ?? "en" }),
      });
      const turn = (await res.json()) as TurnResult;
      if (turn.confirm) setConfirm(turn.confirm);
      if (turn.ui) setSpec(turn.ui);
      setNote(turn.speech ?? "Done.");
      setCanvasId(turn.canvasId ?? null);
    } catch {
      setNote(t.genericError);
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
      const turn = (await res.json()) as TurnResult;
      if (turn.ui) setSpec(turn.ui);
      setNote(turn.speech ?? (approve ? "Done." : "Cancelled."));
    } catch {
      setNote(t.genericError);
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
      const savedId = await persistCanvas(r.next, canvasId);
      if (savedId) {
        setCanvasId(savedId);
        setNote(r.note ? `${r.note} · ${t.refineSaved}` : t.refineSaved);
      } else {
        setNote(r.note ? `${r.note} · ${t.refineSaveFailed}` : t.refineSaveFailed);
      }
    } catch {
      setNote(t.refineError);
    } finally {
      setBusy(false);
    }
  }

  async function persistCanvas(
    next: UISpec,
    existingId: string | null,
  ): Promise<string | null> {
    const fallbackTitle = t.editedCanvas;
    const title = (
      typeof next.children?.find((c) => c.type === "Heading")?.props?.text === "string"
        ? (next.children.find((c) => c.type === "Heading")!.props!.text as string)
        : fallbackTitle
    ).trim().slice(0, 50) || fallbackTitle;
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
      const turn = (await res.json()) as TurnResult;
      return existingId ?? turn.canvasId ?? null;
    } catch {
      return null;
    }
  }

  function undo() {
    setHistory((h) => {
      if (h.length === 0) return h;
      const prev = h[h.length - 1]!;
      setSpec(prev);
      setNote(t.undoLabel);
      return h.slice(0, -1);
    });
  }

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
          args: { ...(payload ?? {}), ...(action.args ?? {}) },
          view: action.view,
          sessionId,
        }),
      });
      const turn = (await res.json()) as TurnResult;
      if (turn.confirm) setConfirm(turn.confirm);
      if (turn.ui) setSpec(turn.ui);
      if (turn.speech) setNote(turn.speech);
      setCanvasId(turn.canvasId ?? null);
    } catch {
      setNote(t.actionError);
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

  // ---------------------------------------------------------------------------
  // First-launch language picker
  // ---------------------------------------------------------------------------

  if (lang === null) {
    return (
      <div className="shell-root">
        <main className="shell-canvas" style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div className="confirm-modal" style={{ maxWidth: 340, textAlign: "center" }}>
            <h2 className="confirm-title" style={{ fontSize: "1.3rem", marginBottom: 8 }}>
              🌐 {UI.en.langHeading}
            </h2>
            <p style={{ color: "var(--ds-text-2)", fontSize: "0.85rem", marginBottom: 24 }}>
              {UI.en.langSub}
            </p>
            <div style={{ display: "flex", gap: 12, justifyContent: "center" }}>
              <button
                className="confirm-ok"
                type="button"
                style={{ flex: 1, fontSize: "1rem", padding: "12px 0" }}
                onClick={() => chooseLang("en")}
              >
                🇺🇸 English
              </button>
              <button
                className="confirm-ok"
                type="button"
                style={{ flex: 1, fontSize: "1rem", padding: "12px 0" }}
                onClick={() => chooseLang("ko")}
              >
                🇰🇷 한국어
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Main shell
  // ---------------------------------------------------------------------------

  return (
    <div className="shell-root">
      <main className="shell-canvas">
        {spec ? (
          <div key={seq} className="canvas-fade">
            {renderUISpec(spec, { onAction })}
          </div>
        ) : (
          <p className="shell-dim">{t.empty}</p>
        )}
      </main>

      {confirm && (
        <div className="confirm-backdrop">
          <div className="confirm-modal">
            <h3 className="confirm-title">{t.confirmTitle}</h3>
            <p className="confirm-body">
              <code>{confirm.tool}</code> ({confirm.sideEffect})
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
                {t.cancel}
              </button>
              <button
                className="confirm-ok"
                type="button"
                onClick={() => void resolveConfirm(true)}
                disabled={busy}
              >
                {t.run}
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className={`shell-commandbar${openclawWorking ? " openclaw-working" : ""}`}>
        {openclawWorking && (
          <div className="openclaw-status" role="status">
            <span className="openclaw-dot" />
            {t.openclawWorking}
          </div>
        )}
        {note && (
          <button
            type="button"
            className={`shell-note ${noteOpen ? "open" : "collapsed"}`}
            onClick={() => setNoteOpen((o) => !o)}
            aria-expanded={noteOpen}
            title={noteOpen ? "Collapse" : "Expand"}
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
              placeholder={t.placeholder}
              autoComplete="off"
              disabled={busy}
            />
          </span>
          <button className="shell-send" type="submit" disabled={busy}>
            {t.send}
          </button>
          <button
            className="shell-secondary"
            type="button"
            onClick={() => submit("refine")}
            disabled={busy || !spec}
            title={t.refine}
          >
            {t.refine}
          </button>
          <button
            className="shell-secondary"
            type="button"
            onClick={undo}
            disabled={busy || history.length === 0}
            title={t.undo}
          >
            {t.undo}
          </button>
          <button
            className="shell-secondary"
            type="button"
            onClick={() => {
              setHistory((h) => (spec ? [...h, spec] : h));
              loadHome();
            }}
            disabled={busy}
            title={t.homeTitle}
          >
            🏠
          </button>
          <button
            className="shell-secondary"
            type="button"
            onClick={() => setShowSettings(true)}
            title={t.settingsTitle}
          >
            ⚙︎
          </button>
        </form>
      </footer>

      {showSettings && (
        <div className="confirm-backdrop">
          <div className="confirm-modal">
            <h3 className="confirm-title">{t.settingsHeading}</h3>
            <p className="confirm-body">{t.settingsBody}</p>
            <input
              ref={baseRef}
              className="shell-input"
              defaultValue={apiBase()}
              placeholder={t.settingsPlaceholder}
              autoComplete="off"
              style={{ width: "100%", marginTop: 4 }}
            />
            <div style={{ marginTop: 12, display: "flex", gap: 8, alignItems: "center" }}>
              <span style={{ fontSize: "0.8rem", color: "var(--ds-text-2)", flex: 1 }}>
                {t.langEn === "English" ? "Language:" : "언어:"}
              </span>
              <button
                className={`shell-secondary${lang === "en" ? " active" : ""}`}
                type="button"
                style={{ fontWeight: lang === "en" ? 700 : 400 }}
                onClick={() => chooseLang("en")}
              >
                EN
              </button>
              <button
                className={`shell-secondary${lang === "ko" ? " active" : ""}`}
                type="button"
                style={{ fontWeight: lang === "ko" ? 700 : 400 }}
                onClick={() => chooseLang("ko")}
              >
                KO
              </button>
            </div>
            <div className="confirm-actions">
              <button className="confirm-cancel" type="button" onClick={() => setShowSettings(false)}>
                {t.close}
              </button>
              <button
                className="confirm-ok"
                type="button"
                onClick={saveSettings}
                style={{ background: "linear-gradient(135deg, var(--ds-accent), var(--ds-accent-2))", color: "#fff" }}
              >
                {t.save}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
