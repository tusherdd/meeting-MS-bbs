import { describe, expect, it, vi } from "vitest";
import { APP_FILE_HANDLER, isInApp, openInAppViewer, toDataUrl } from "@/lib/in-app-viewer";

/** v1.25 app fix: inside the Android app a PDF / image opens in the app's own viewer in one tap. */
const BROWSER =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36";
const APP = `${BROWSER} BBSMeetingApp/1.0.0`;

const pdf = { blob: new Blob(["%PDF-1.4"], { type: "application/pdf" }), filename: "রিপোর্ট.pdf" };

function bridge(result: unknown) {
  const callHandler = vi.fn<(name: string, payload: unknown) => Promise<unknown>>(() =>
    Promise.resolve(result),
  );
  return { callHandler, win: { flutter_inappwebview: { callHandler } } };
}

describe("isInApp", () => {
  it("only with the app's user agent mark", () => {
    expect(isInApp(APP)).toBe(true);
    expect(isInApp(BROWSER)).toBe(false);
    expect(isInApp("")).toBe(false);
    expect(isInApp(null)).toBe(false);
  });
});

describe("toDataUrl", () => {
  it("encodes the bytes with the given type", async () => {
    expect(await toDataUrl(new Blob(["abc"]), "application/pdf")).toBe(
      "data:application/pdf;base64,YWJj",
    );
  });
});

describe("openInAppViewer", () => {
  it("in the app: sends a view request to the bridge and reports success", async () => {
    const b = bridge({ ok: true });
    await expect(
      openInAppViewer(pdf, "application/pdf", { userAgent: APP, win: b.win }),
    ).resolves.toBe(true);
    expect(b.callHandler).toHaveBeenCalledWith(APP_FILE_HANDLER, {
      ok: true,
      action: "view",
      fallback: true,
      name: "রিপোর্ট.pdf",
      mime: "application/pdf",
      dataUrl: "data:application/pdf;base64,JVBERi0xLjQ=",
    });
  });

  it("type from the Blob when the API gave none; images too", async () => {
    const b = bridge({ ok: true });
    const png = { blob: new Blob([new Uint8Array([1])], { type: "image/png" }), filename: "a.png" };
    await expect(openInAppViewer(png, null, { userAgent: APP, win: b.win })).resolves.toBe(true);
    expect(b.callHandler.mock.calls[0][1]).toMatchObject({ mime: "image/png" });
  });

  it("normal browser: never calls the bridge (the panel works as before)", async () => {
    const b = bridge({ ok: true });
    await expect(
      openInAppViewer(pdf, "application/pdf", { userAgent: BROWSER, win: b.win }),
    ).resolves.toBe(false);
    expect(b.callHandler).not.toHaveBeenCalled();
  });

  it("DOCX and other types are not viewed in the app", async () => {
    const b = bridge({ ok: true });
    const docx = { blob: new Blob(["x"]), filename: "a.docx" };
    const type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    await expect(openInAppViewer(docx, type, { userAgent: APP, win: b.win })).resolves.toBe(false);
    expect(b.callHandler).not.toHaveBeenCalled();
  });

  it("falls back (false) without a bridge, on a refusal or an error", async () => {
    await expect(
      openInAppViewer(pdf, "application/pdf", { userAgent: APP, win: {} }),
    ).resolves.toBe(false);
    for (const result of [{ ok: false }, null, undefined, "ok"]) {
      const b = bridge(result);
      await expect(
        openInAppViewer(pdf, "application/pdf", { userAgent: APP, win: b.win }),
      ).resolves.toBe(false);
    }
    const failing = {
      flutter_inappwebview: { callHandler: () => Promise.reject(new Error("bridge gone")) },
    };
    await expect(
      openInAppViewer(pdf, "application/pdf", { userAgent: APP, win: failing }),
    ).resolves.toBe(false);
  });
});
