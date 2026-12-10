import { describe, expect, it, vi } from "vitest";
import {
  APP_SCAN_HANDLER,
  appVersion,
  canScanInApp,
  scanNoticeInApp,
  scanResultToOutcome,
} from "@/lib/scan-bridge";

/** v1.27 part B (SPEC.md §15): the notice scan bridge (mobile/lib/bridge/scan_notice_handler.dart). */
const ua = (version: string) =>
  `Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile BBSMeetingApp/${version}`;
const BROWSER_UA = "Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile";

function env(userAgent: string, answer: unknown) {
  const callHandler = vi.fn(() => Promise.resolve(answer));
  return { env: { userAgent, win: { flutter_inappwebview: { callHandler } } }, callHandler };
}

describe("scan bridge (v1.27)", () => {
  it("reads the app version from the user agent", () => {
    expect(appVersion(ua("1.2.0"))).toEqual([1, 2, 0]);
    expect(appVersion(ua("1.10"))).toEqual([1, 10, 0]);
    expect(appVersion(BROWSER_UA)).toBeNull();
    expect(appVersion(null)).toBeNull();
  });

  it("the button only from app 1.2.0 on, never in a browser", () => {
    for (const v of ["1.2.0", "1.2.1", "1.3.0", "1.10.0", "2.0.0"]) expect(canScanInApp(ua(v))).toBe(true);
    for (const v of ["1.1.0", "1.0.2", "0.9.9"]) expect(canScanInApp(ua(v))).toBe(false);
    expect(canScanInApp(BROWSER_UA)).toBe(false);
    expect(canScanInApp(undefined)).toBe(false);
  });

  it("success → a File with the app's name, type and bytes", async () => {
    const outcome = scanResultToOutcome({
      ok: true,
      fileName: "notice-scan-20261210-0905.pdf",
      mimeType: "application/pdf",
      base64: btoa("%PDF-1.4"),
    });
    expect(outcome.kind).toBe("file");
    if (outcome.kind !== "file") return;
    expect(outcome.file.name).toBe("notice-scan-20261210-0905.pdf");
    expect(outcome.file.type).toBe("application/pdf");
    expect(new TextDecoder().decode(await outcome.file.arrayBuffer())).toBe("%PDF-1.4");
  });

  it("cancel, errors and odd answers", () => {
    expect(scanResultToOutcome({ ok: false, cancelled: true })).toEqual({ kind: "cancelled" });
    for (const answer of [
      null,
      undefined,
      "x",
      { ok: false },
      { ok: false, error: "unavailable" },
      { ok: true },
      { ok: true, fileName: "a.png", mimeType: "image/png", base64: "AA==" },
      { ok: true, fileName: "a.pdf", mimeType: "application/pdf", base64: "" },
      { ok: true, fileName: "a.pdf", mimeType: "application/pdf", base64: "***" },
    ]) {
      expect(scanResultToOutcome(answer)).toEqual({ kind: "failed" });
    }
  });

  it("calls the app's scanNotice handler only inside the app (1.2.0+)", async () => {
    const answer = { ok: false, cancelled: true };
    const inApp = env(ua("1.2.0"), answer);
    expect(await scanNoticeInApp(inApp.env)).toEqual({ kind: "cancelled" });
    expect(inApp.callHandler).toHaveBeenCalledWith(APP_SCAN_HANDLER);

    for (const userAgent of [BROWSER_UA, ua("1.1.0")]) {
      const outside = env(userAgent, answer);
      expect(await scanNoticeInApp(outside.env)).toEqual({ kind: "failed" });
      expect(outside.callHandler).not.toHaveBeenCalled();
    }
    expect(await scanNoticeInApp({ userAgent: ua("1.2.0"), win: {} })).toEqual({ kind: "failed" });
    const failing = { userAgent: ua("1.2.0"), win: { flutter_inappwebview: { callHandler: () => Promise.reject(new Error("x")) } } };
    expect(await scanNoticeInApp(failing)).toEqual({ kind: "failed" });
  });
});
