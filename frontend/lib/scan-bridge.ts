/**
 * v1.27 part B (SPEC.md §15, §6.8): scan a paper notice with the phone camera inside the Android app.
 *
 * Bridge contract (mobile/lib/bridge/scan_notice_handler.dart): `callHandler("scanNotice")` opens the
 * Google Play services document scanner (edges, crop, deskew, up to 10 pages) and answers
 * - `{ ok: true, fileName, mimeType, base64 }` — one page: JPEG, several pages: PDF, under 5 MB;
 * - `{ ok: false, cancelled: true }` — the user closed the scanner;
 * - `{ ok: false, error }` — the scanner could not start, the file stayed too large, ….
 * The file then goes through the notice field exactly like a chosen file (same checks, upload, OCR).
 * In a normal browser nothing here runs, and the button is not shown.
 */
import { APP_USER_AGENT_MARK } from "@/lib/mobile-app";

export const APP_SCAN_HANDLER = "scanNotice";

/** The first app version with the "scanNotice" handler (older apps would never answer). */
export const SCAN_MIN_APP_VERSION = [1, 2, 0] as const;

interface BridgeWindow {
  flutter_inappwebview?: { callHandler?: (name: string, ...args: unknown[]) => Promise<unknown> };
}

export interface ScanBridgeEnv {
  userAgent: string;
  win: BridgeWindow;
}

function browserEnv(): ScanBridgeEnv {
  return { userAgent: navigator.userAgent, win: window as BridgeWindow };
}

/** "… BBSMeetingApp/1.2.0" → [1, 2, 0]; null outside the app or for an odd version. */
export function appVersion(userAgent: string | null | undefined): number[] | null {
  if (!userAgent) return null;
  const match = new RegExp(`${APP_USER_AGENT_MARK}/(\\d+)\\.(\\d+)(?:\\.(\\d+))?`).exec(userAgent);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

/** True only inside the app from version 1.2.0 on. */
export function canScanInApp(userAgent: string | null | undefined): boolean {
  const version = appVersion(userAgent);
  if (!version) return false;
  for (let i = 0; i < SCAN_MIN_APP_VERSION.length; i++) {
    if (version[i] !== SCAN_MIN_APP_VERSION[i]) return version[i] > SCAN_MIN_APP_VERSION[i];
  }
  return true;
}

export type ScanOutcome =
  | { kind: "file"; file: File }
  | { kind: "cancelled" }
  | { kind: "failed" };

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const SCAN_TYPES = new Set(["application/pdf", "image/jpeg"]);

/** The app's answer → a File (or why there is none). Exported for the unit tests. */
export function scanResultToOutcome(result: unknown): ScanOutcome {
  if (typeof result !== "object" || result === null) return { kind: "failed" };
  const r = result as Record<string, unknown>;
  if (r.ok !== true) return r.cancelled === true ? { kind: "cancelled" } : { kind: "failed" };
  const { fileName, mimeType, base64 } = r;
  if (typeof fileName !== "string" || typeof mimeType !== "string" || typeof base64 !== "string")
    return { kind: "failed" };
  if (!SCAN_TYPES.has(mimeType) || !base64) return { kind: "failed" };
  try {
    const bytes = base64ToBytes(base64);
    if (bytes.length === 0) return { kind: "failed" };
    return { kind: "file", file: new File([bytes], fileName, { type: mimeType }) };
  } catch {
    return { kind: "failed" };
  }
}

/** Opens the app's scanner and waits for the user (no time limit: scanning takes a while). */
export async function scanNoticeInApp(env: ScanBridgeEnv = browserEnv()): Promise<ScanOutcome> {
  if (!canScanInApp(env.userAgent)) return { kind: "failed" };
  const bridge = env.win.flutter_inappwebview;
  const callHandler = bridge?.callHandler;
  if (typeof callHandler !== "function") return { kind: "failed" };
  try {
    return scanResultToOutcome(await callHandler.call(bridge, APP_SCAN_HANDLER));
  } catch {
    return { kind: "failed" };
  }
}
