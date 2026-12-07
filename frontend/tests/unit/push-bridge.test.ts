import { describe, expect, it, vi } from "vitest";
import {
  APP_PUSH_TOKEN_HANDLER,
  PUSH_BRIDGE_TIMEOUT_MS,
  forgetAppDevice,
  getAppPushToken,
} from "@/lib/push-bridge";

const APP_UA = "Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile BBSMeetingApp/1.0.2";
const BROWSER_UA = "Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile";

function env(userAgent: string, answer: unknown) {
  const callHandler = vi.fn(() => Promise.resolve(answer));
  return { env: { userAgent, win: { flutter_inappwebview: { callHandler } } }, callHandler };
}

describe("push bridge (v1.26)", () => {
  it("reads the token from the app's bbsPushToken handler", async () => {
    const { env: e, callHandler } = env(APP_UA, { ok: true, token: "tok-123" });
    expect(await getAppPushToken(e)).toBe("tok-123");
    expect(callHandler).toHaveBeenCalledWith(APP_PUSH_TOKEN_HANDLER);
  });

  it("outside the app: never touches the bridge", async () => {
    const { env: e, callHandler } = env(BROWSER_UA, { ok: true, token: "tok-123" });
    expect(await getAppPushToken(e)).toBeNull();
    expect(callHandler).not.toHaveBeenCalled();
  });

  it("no bridge, refusal, odd answers → null", async () => {
    expect(await getAppPushToken({ userAgent: APP_UA, win: {} })).toBeNull();
    for (const answer of [null, { ok: false }, { ok: true }, { ok: true, token: "" }, "tok"]) {
      expect(await getAppPushToken(env(APP_UA, answer).env)).toBeNull();
    }
  });

  it("logout in the app: DELETE /devices with the token, errors swallowed", async () => {
    const remove = vi.fn(() => Promise.reject(new Error("offline")));
    await expect(
      forgetAppDevice(remove, env(APP_UA, { ok: true, token: "tok-9" }).env),
    ).resolves.toBeUndefined();
    expect(remove).toHaveBeenCalledWith("tok-9");
  });

  it("logout in a browser: no call at all", async () => {
    const remove = vi.fn(() => Promise.resolve());
    await forgetAppDevice(remove, env(BROWSER_UA, { ok: true, token: "tok-9" }).env);
    expect(remove).not.toHaveBeenCalled();
  });

  it("a silent bridge never blocks the logout", async () => {
    vi.useFakeTimers();
    try {
      const silent = {
        userAgent: APP_UA,
        win: { flutter_inappwebview: { callHandler: () => new Promise<unknown>(() => {}) } },
      };
      const remove = vi.fn(() => Promise.resolve());
      const done = forgetAppDevice(remove, silent);
      await vi.advanceTimersByTimeAsync(PUSH_BRIDGE_TIMEOUT_MS + 1);
      await expect(done).resolves.toBeUndefined();
      expect(remove).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
