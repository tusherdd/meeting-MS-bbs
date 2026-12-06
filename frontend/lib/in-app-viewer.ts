/**
 * v1.25 app fix (owner decision 2026-12-05): inside the Android app (user agent contains
 * "BBSMeetingApp", mobile/lib/config.dart) a PDF or image opens in the app's own viewer in one tap,
 * not in the website panel. The app's JavaScript bridge handler `bbsSaveFile`
 * (mobile/lib/bridge/file_save_handler.dart) takes `{ ok, action: "view", fallback: true, name,
 * mime, dataUrl }`. In a normal browser nothing here runs; when the bridge is missing or refuses,
 * the panel is used (`fallback: true`: the app then shows no "ডাউনলোড করা যায়নি" message).
 */
import type { DownloadedFile } from "@/lib/api";
import { bareMime, viewKind } from "@/lib/file-viewer";
import { APP_USER_AGENT_MARK } from "@/lib/mobile-app";

export const APP_FILE_HANDLER = "bbsSaveFile";

interface BridgeWindow {
  flutter_inappwebview?: { callHandler?: (name: string, ...args: unknown[]) => Promise<unknown> };
}

export function isInApp(userAgent: string | null | undefined): boolean {
  return !!userAgent && userAgent.includes(APP_USER_AGENT_MARK);
}

/** `data:<type>;base64,…` of a Blob (arrayBuffer + btoa: works in browsers and in Node tests). */
export async function toDataUrl(blob: Blob, type: string): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:${type};base64,${btoa(binary)}`;
}

/**
 * Hands a downloaded PDF / JPG / PNG to the app's viewer. True only when the app took it; false
 * outside the app, for other types, without the bridge, or on any error (then show the panel).
 */
export async function openInAppViewer(
  file: DownloadedFile,
  mime: string | null,
  env: { userAgent: string; win: BridgeWindow } = {
    userAgent: navigator.userAgent,
    win: window as BridgeWindow,
  },
): Promise<boolean> {
  if (!isInApp(env.userAgent)) return false;
  const type = bareMime(mime ?? file.blob.type);
  if (viewKind(type) === "download") return false;
  const callHandler = env.win.flutter_inappwebview?.callHandler;
  if (typeof callHandler !== "function") return false;
  try {
    const dataUrl = await toDataUrl(file.blob, type);
    const result = await callHandler.call(env.win.flutter_inappwebview, APP_FILE_HANDLER, {
      ok: true,
      action: "view",
      // The panel opens when the app refuses: the app shows no "download failed" message then.
      fallback: true,
      name: file.filename,
      mime: type,
      dataUrl,
    });
    return (
      typeof result === "object" && result !== null && (result as { ok?: unknown }).ok === true
    );
  } catch {
    return false;
  }
}
