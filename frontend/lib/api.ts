/**
 * The one fetch client for the backend.
 * - Calls the same origin (/api/v1/...); next.config.ts forwards it to the NestJS backend.
 * - Auth lives only in httpOnly cookies set by the backend: no token is ever read or stored here.
 * - On 401 it calls POST /auth/refresh once (shared by all requests that fail at the same time)
 *   and retries the original request a single time.
 * - Errors become ApiError with the backend's message and the requestId.
 * - Every call sends Accept-Language: en | bn from the `lang` cookie (v1.6), so the backend answers
 *   errors in the UI language (its PDFs, mails and notifications stay Bangla).
 */
import { currentLocale } from "@/lib/i18n";
import { messagesFor } from "@/messages";
import type { ApiErrorBody } from "./types";
import { normalizeBanglaDeep } from "@/lib/bangla";

const API_BASE = "/api/v1";

/** Same-origin URL of a backend path, for plain links (e.g. the APK download, v1.25). */
export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

export class ApiError extends Error {
  readonly status: number;
  readonly requestId?: string;
  /** The parsed error body (e.g. `blocking` for a meeting clash). */
  readonly body?: ApiErrorBody;

  constructor(status: number, message: string, requestId?: string, body?: ApiErrorBody) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.requestId = requestId;
    this.body = body;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/**
 * v1.24: the request id of a failed call. The backend sends it (header / body) only to a
 * SUPER_ADMIN, so for everybody else this is undefined and no "Request ID" line is shown.
 */
export function requestIdOf(error: unknown): string | undefined {
  if (isApiError(error)) return error.requestId || undefined;
  // Errors re-thrown during rendering may be plain objects that kept the field.
  if (typeof error === "object" && error !== null && "requestId" in error) {
    const id = (error as { requestId?: unknown }).requestId;
    return typeof id === "string" && id ? id : undefined;
  }
  return undefined;
}

type QueryValue = string | number | boolean | null | undefined;

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  query?: Record<string, QueryValue>;
  signal?: AbortSignal;
  /** Do not try a refresh on 401 (login, refresh itself, public pages). */
  noRefresh?: boolean;
}

/** Paths where a 401 means "wrong input", not "session expired". */
const NO_REFRESH_PATHS = ["/auth/login", "/auth/refresh", "/auth/logout"];

let refreshInFlight: Promise<boolean> | null = null;

/** Exactly one POST /auth/refresh at a time; everybody waiting gets the same result. */
function refreshSession(): Promise<boolean> {
  refreshInFlight ??= fetch(`${API_BASE}/auth/refresh`, {
    method: "POST",
    credentials: "include",
    headers: { Accept: "application/json" },
  })
    .then((res) => res.ok)
    .catch(() => false)
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

function buildUrl(path: string, query?: RequestOptions["query"]): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, normalizeBanglaDeep(String(value), key));
    }
  }
  const qs = params.toString();
  return `${API_BASE}${path}${qs ? `?${qs}` : ""}`;
}

async function parseBody(res: Response): Promise<unknown> {
  if (res.status === 204) return undefined;
  const type = res.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    try {
      return await res.json();
    } catch {
      return undefined;
    }
  }
  const text = await res.text();
  return text || undefined;
}

function toApiError(res: Response, body: unknown): ApiError {
  const requestId = res.headers.get("x-request-id") ?? undefined;
  if (body && typeof body === "object" && "message" in body) {
    const errorBody = body as ApiErrorBody;
    const message = Array.isArray(errorBody.message)
      ? errorBody.message.join(" ")
      : String(errorBody.message || messagesFor(currentLocale()).errors.unknown);
    return new ApiError(res.status, message, errorBody.requestId ?? requestId, errorBody);
  }
  return new ApiError(res.status, messagesFor(currentLocale()).errors.unknown, requestId);
}

async function send(path: string, options: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Accept-Language": currentLocale(),
    // WebKit replaces a script's Accept-Language with the browser language; X-Lang wins on the backend.
    "X-Lang": currentLocale(),
  };
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body; // the browser sets the multipart boundary
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    // Bangla nukta letters in the stored form (SPEC.md §13.13); the backend does the same.
    body = JSON.stringify(normalizeBanglaDeep(options.body));
  }
  try {
    return await fetch(buildUrl(path, options.query), {
      method: options.method ?? "GET",
      credentials: "include",
      headers,
      body,
      signal: options.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, messagesFor(currentLocale()).errors.network);
  }
}

/** Listeners for "the session is gone" (refresh failed): the guard sends the user to /login. */
type SessionListener = () => void;
const sessionListeners = new Set<SessionListener>();

export function onSessionExpired(listener: SessionListener): () => void {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

async function sendWithRefresh(path: string, options: RequestOptions): Promise<Response> {
  let res = await send(path, options);
  const mayRefresh = !options.noRefresh && !NO_REFRESH_PATHS.includes(path);
  if (res.status === 401 && mayRefresh) {
    if (await refreshSession()) {
      res = await send(path, options);
    }
    // Still 401 after a refresh attempt: the session really ended (expired, revoked, logged out elsewhere).
    if (res.status === 401 && path !== "/auth/me") sessionListeners.forEach((l) => l());
  }
  return res;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const res = await sendWithRefresh(path, options);
  const body = await parseBody(res);
  if (!res.ok) throw toApiError(res, body);
  return body as T;
}

export interface DownloadedFile {
  blob: Blob;
  filename: string;
}

/** `attachment; filename="meeting-report-2026-11.pdf"` → the file name (RFC 6266 basics). */
function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ""));
    } catch {
      // fall through to the plain form
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  const name = plain?.[1]?.trim();
  // Never accept a path, only a plain file name.
  return name && !/[\\/]/.test(name) ? name : fallback;
}

/** GET a file (PDF) as a Blob, with the same session refresh and Bangla errors as api(). */
export async function apiDownload(
  path: string,
  options: Pick<RequestOptions, "query" | "signal"> & { fallbackName: string },
): Promise<DownloadedFile> {
  const res = await sendWithRefresh(path, { query: options.query, signal: options.signal });
  if (!res.ok) throw toApiError(res, await parseBody(res));
  return {
    blob: await res.blob(),
    filename: filenameFromDisposition(res.headers.get("content-disposition"), options.fallbackName),
  };
}

/** Let the browser save a downloaded Blob under `filename`. */
export function saveBlob({ blob, filename }: DownloadedFile): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * v1.11: POST multipart form data with upload progress (fetch has no upload progress, so this uses
 * XMLHttpRequest). Same rules as api(): cookies, language headers, one refresh + retry on 401,
 * errors as ApiError with the backend's message.
 */
export async function apiUpload<T>(
  path: string,
  form: FormData,
  options: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<T> {
  const attempt = () =>
    new Promise<{ status: number; body: unknown; requestId?: string }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API_BASE}${path}`);
      xhr.withCredentials = true;
      xhr.setRequestHeader("Accept", "application/json");
      xhr.setRequestHeader("Accept-Language", currentLocale());
      xhr.setRequestHeader("X-Lang", currentLocale());
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) options.onProgress?.(e.loaded / e.total);
      };
      xhr.onload = () => {
        let body: unknown = undefined;
        try {
          body = xhr.responseText ? JSON.parse(xhr.responseText) : undefined;
        } catch {
          body = undefined;
        }
        resolve({
          status: xhr.status,
          body,
          requestId: xhr.getResponseHeader("x-request-id") ?? undefined,
        });
      };
      xhr.onerror = () => reject(new ApiError(0, messagesFor(currentLocale()).errors.network));
      xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
      options.signal?.addEventListener("abort", () => xhr.abort(), { once: true });
      xhr.send(form);
    });

  let res = await attempt();
  if (res.status === 401) {
    if (await refreshSession()) res = await attempt();
    if (res.status === 401) sessionListeners.forEach((l) => l());
  }
  if (res.status < 200 || res.status >= 300) {
    const fake = new Response(null, {
      status: res.status,
      headers: res.requestId ? { "x-request-id": res.requestId } : {},
    });
    throw toApiError(fake, res.body);
  }
  options.onProgress?.(1);
  return res.body as T;
}
