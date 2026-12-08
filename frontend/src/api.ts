/* Small fetch wrapper for the REST API at /api/v1. */
const BASE = "/api/v1";

export type User = {
  user_id: number;
  outlet_id: number | null;
  name: string;
  username: string;
  role: "CASHIER" | "MANAGER" | "CLERK" | "ADMIN";
  discount_limit_pct: string;
  has_pin: boolean;
};

export const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string | null) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      /* private mode: fine, the session just won't persist */
    }
  },
};

export class ApiError extends Error {
  status: number;
  detail: any;
  constructor(status: number, detail: any) {
    super(describe(detail));
    this.status = status;
    this.detail = detail;
  }
}

function describe(detail: any): string {
  if (detail == null) return "Something went wrong";
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    // FastAPI validation errors
    return detail.map((d) => `${(d.loc || []).slice(1).join(".")}: ${d.msg}`).join("; ");
  }
  if (detail.message) {
    const extra = detail.blockers || detail.errors;
    if (extra) return `${detail.message}: ${extra.join("; ")}`;
    if (detail.short)
      return `${detail.message}: ${detail.short
        .map((s: any) => `${s.name} (have ${Number(s.on_hand ?? 0)}, need ${Number(s.wanted ?? 0)})`)
        .join(", ")}`;
    return detail.message;
  }
  return JSON.stringify(detail);
}

let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

function headers(extra?: Record<string, string>): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json", ...(extra || {}) };
  const token = store.get("token");
  if (token) h.Authorization = `Bearer ${token}`;
  const outlet = store.get("outlet_id");
  if (outlet) h["X-Outlet-Id"] = outlet;
  return h;
}

async function request<T>(method: string, path: string, body?: any, extra?: Record<string, string>): Promise<T> {
  const res = await fetch(BASE + path, {
    method,
    headers: headers(extra),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && path !== "/auth/login") onUnauthorized();
  const text = await res.text();
  const data = text ? safeJson(text) : null;
  if (!res.ok) throw new ApiError(res.status, data?.detail ?? data ?? res.statusText);
  return data as T;
}

function safeJson(t: string) {
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}

export function qs(params: Record<string, any>): string {
  const p = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  });
  const s = p.toString();
  return s ? `?${s}` : "";
}

export const api = {
  get: <T = any>(path: string) => request<T>("GET", path),
  post: <T = any>(path: string, body?: any, extra?: Record<string, string>) => request<T>("POST", path, body ?? {}, extra),
  patch: <T = any>(path: string, body: any) => request<T>("PATCH", path, body),
  async download(path: string, filename: string) {
    const res = await fetch(BASE + path, { headers: headers() });
    if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null))?.detail);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  },
};

export function newKey(): string {
  return crypto.randomUUID();
}
