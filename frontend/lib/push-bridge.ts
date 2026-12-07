/**
 * v1.26 part A (SPEC.md §6.5, §15): push notifications inside the Android app.
 *
 * Bridge contract (implemented by the app, mobile part B): the handler `getPushToken` (mobile/lib/bridge/push_token_handler.dart)
 * (`window.flutter_inappwebview.callHandler("getPushToken")`) answers `{ ok: true, token: "<FCM token>" }`,
 * or `{ ok: false }` / `null` when the app has no token. The website only READS the token here:
 * the app itself registers it with POST /api/v1/devices after login.
 *
 * In a normal browser nothing here runs.
 */
import { isInApp } from "@/lib/in-app-viewer";

export const APP_PUSH_TOKEN_HANDLER = "getPushToken";

/** The logout must never hang on the app: give up after this long. */
export const PUSH_BRIDGE_TIMEOUT_MS = 2000;

interface BridgeWindow {
  flutter_inappwebview?: { callHandler?: (name: string, ...args: unknown[]) => Promise<unknown> };
}

export interface PushBridgeEnv {
  userAgent: string;
  win: BridgeWindow;
}

function browserEnv(): PushBridgeEnv {
  return { userAgent: navigator.userAgent, win: window as BridgeWindow };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/** The app's push token, or null (outside the app, no bridge, no token, error or timeout). */
export async function getAppPushToken(env: PushBridgeEnv = browserEnv()): Promise<string | null> {
  if (!isInApp(env.userAgent)) return null;
  const bridge = env.win.flutter_inappwebview;
  const callHandler = bridge?.callHandler;
  if (typeof callHandler !== "function") return null;
  const result = await withTimeout(
    Promise.resolve().then(() => callHandler.call(bridge, APP_PUSH_TOKEN_HANDLER)),
    PUSH_BRIDGE_TIMEOUT_MS,
  );
  if (typeof result !== "object" || result === null) return null;
  const { ok, token } = result as { ok?: unknown; token?: unknown };
  return ok === true && typeof token === "string" && token.length > 0 ? token : null;
}

/**
 * Before logging out inside the app: DELETE /api/v1/devices for this phone, so it stops getting
 * this user's notifications. Never throws and never blocks the logout for long; outside the app
 * it does nothing.
 */
export async function forgetAppDevice(
  removeDevice: (token: string) => Promise<unknown>,
  env: PushBridgeEnv = browserEnv(),
): Promise<void> {
  try {
    const token = await getAppPushToken(env);
    if (!token) return;
    await withTimeout(removeDevice(token), PUSH_BRIDGE_TIMEOUT_MS);
  } catch {
    // The logout goes on regardless; a stale token is also removed when Firebase reports it.
  }
}
