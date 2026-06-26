// Backend base URL resolution, so the same build runs both as a localhost web
// app (relative "/api", proxied by Vite) and as a packaged Android app pointing
// at a remote orchestrator (e.g. a Cloudflare tunnel URL).
//
// Priority: runtime override (localStorage, set in-app) > build-time default
// (VITE_API_BASE) > "" (relative — dev/web via the Vite proxy).

const KEY = "anr_api_base";

export function apiBase(): string {
  const saved =
    typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
  const base = saved ?? import.meta.env.VITE_API_BASE ?? "";
  return base.replace(/\/+$/, "");
}

export function setApiBase(url: string): void {
  const clean = url.trim().replace(/\/+$/, "");
  if (clean) localStorage.setItem(KEY, clean);
  else localStorage.removeItem(KEY);
}

/** True once a backend URL has been configured (relative dev mode counts too). */
export function backendConfigured(): boolean {
  if (apiBase() !== "") return true;
  // relative mode only makes sense when served from the orchestrator's origin
  return typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "";
}

export function api(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${apiBase()}${path}`, init);
}
