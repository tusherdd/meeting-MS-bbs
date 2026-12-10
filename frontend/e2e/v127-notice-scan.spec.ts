import { deflateSync } from "node:zlib";
import { expect, test, type Page, type Route } from "@playwright/test";
import { bn } from "../messages/bn";
import { pageAs } from "./support/helpers";

/**
 * v1.27 part B (SPEC.md §6.8, §15): the notice field
 * - inside the Android app (user agent "BBSMeetingApp/1.2.0"): "ক্যামেরা দিয়ে স্ক্যান করুন" next to the
 *   file input; the app's bridge is mocked (window.flutter_inappwebview.callHandler("scanNotice")); the
 *   scanned file takes the path of a chosen file (fill button, POST /meetings/notice-extract);
 * - not in a browser or an older app;
 * - everywhere: a JPG / PNG over 5 MB is made smaller in the browser, a PDF over 5 MB is refused.
 * The extraction endpoint is mocked (no OCR runs); nothing is saved.
 */
const EXTRACT = "**/api/v1/meetings/notice-extract";
const appUa = (version: string) =>
  `Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36 BBSMeetingApp/${version}`;

/** A tiny synthetic two-page "scan" (no personal data). */
const SCAN_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n",
  "latin1",
);
const SCAN_NAME = "notice-scan-20261210-0905.pdf";

const EMPTY_EXTRACTION = {
  method: "OCR",
  fields: {
    title: "স্ক্যান করা নোটিশের সভা",
    date: null,
    startTime: null,
    endTime: null,
    venue: null,
    agenda: null,
  },
  chair: null,
  participants: { sure: [], maybe: [], unmatched: [], guestSure: [] },
  warnings: [],
};

/** The app's bridge: answers "scanNotice" with window.__scanAnswer (set per step). */
async function mockAppBridge(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __scanAnswer: unknown;
      __scanCalls: number;
      flutter_inappwebview: { callHandler: (name: string) => Promise<unknown> };
    };
    w.__scanAnswer = { ok: false, cancelled: true };
    w.__scanCalls = 0;
    w.flutter_inappwebview = {
      callHandler: (name: string) => {
        if (name !== "scanNotice") return Promise.resolve(null);
        w.__scanCalls += 1;
        return Promise.resolve(w.__scanAnswer);
      },
    };
  });
}

async function setScanAnswer(page: Page, answer: unknown) {
  await page.evaluate((a) => {
    (window as unknown as { __scanAnswer: unknown }).__scanAnswer = a;
  }, answer);
}

/** Name, type and size of the file the input shows. */
function inputFile(page: Page) {
  return page
    .getByTestId("notice-field")
    .locator('input[type="file"]')
    .evaluate((input: HTMLInputElement) => {
      const f = input.files?.[0];
      return f ? { name: f.name, type: f.type, size: f.size } : null;
    });
}

/** CRC-32 for the PNG chunks. */
function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/**
 * A synthetic "phone photo": an uncompressed RGB gradient PNG (deflate level 0), 3200 × 1000 px,
 * about 9.6 MB — over the 5 MB limit, but it becomes a small JPEG.
 */
function bigPng(width = 3200, height = 1000): Buffer {
  const row = 1 + width * 3;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    raw[y * row] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const i = y * row + 1 + x * 3;
      raw[i] = x & 0xff;
      raw[i + 1] = y & 0xff;
      raw[i + 2] = 200;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test.describe("v1.27 notice scan in the Android app", () => {
  test("scan button next to the file input; the scan goes through the normal fill flow", async ({
    browser,
    browserName,
  }) => {
    const org = await pageAs(browser, "dd1", "bn", appUa("1.2.0"));
    await mockAppBridge(org);
    const sent: string[] = [];
    await org.route(EXTRACT, async (route: Route) => {
      sent.push(route.request().postDataBuffer()?.toString("latin1") ?? "");
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(EMPTY_EXTRACTION),
      });
    });
    try {
      await org.goto("/meetings/new");
      const field = org.getByTestId("notice-field");
      const scan = field.getByRole("button", { name: bn.notice.scan });
      await expect(scan).toBeVisible();
      // Next to the file input (same row on a wide screen).
      const inputBox = await field.locator('input[type="file"]').boundingBox();
      const scanBox = await scan.boundingBox();
      expect(scanBox!.x).toBeGreaterThan(inputBox!.x);
      expect(Math.abs(scanBox!.y + scanBox!.height / 2 - (inputBox!.y + inputBox!.height / 2))).toBeLessThan(
        scanBox!.height,
      );

      // Cancel: nothing happens, no message.
      await scan.click();
      await expect(scan).toBeEnabled();
      expect(await org.evaluate(() => (window as unknown as { __scanCalls: number }).__scanCalls)).toBe(1);
      await expect(field.getByRole("alert")).toHaveCount(0);
      expect(await inputFile(org)).toBeNull();

      // The scanner could not start: one message, the file input still works.
      await setScanAnswer(org, { ok: false, error: "unavailable" });
      await scan.click();
      await expect(field.getByRole("alert")).toHaveText(bn.notice.scanFailed);

      // A two-page scan (PDF): shown in the input, then "নোটিশ থেকে পূরণ করুন" sends it.
      await setScanAnswer(org, {
        ok: true,
        fileName: SCAN_NAME,
        mimeType: "application/pdf",
        base64: SCAN_PDF.toString("base64"),
      });
      await scan.click();
      await expect(field.getByRole("alert")).toHaveCount(0);
      expect(await inputFile(org)).toEqual({
        name: SCAN_NAME,
        type: "application/pdf",
        size: SCAN_PDF.length,
      });
      // The exact bytes the app sent are in the File (all browsers).
      const bytes = await field
        .locator('input[type="file"]')
        .evaluate(async (input: HTMLInputElement) =>
          Array.from(new Uint8Array(await input.files![0].arrayBuffer())),
        );
      expect(Buffer.from(bytes).equals(SCAN_PDF)).toBe(true);
      const fill = org.getByRole("button", { name: bn.noticeFill.button });
      await expect(fill).toBeVisible();
      await fill.click();
      await expect(org.getByLabel(bn.meetingForm.title)).toHaveValue("স্ক্যান করা নোটিশের সভা");
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain(`filename="${SCAN_NAME}"`);
      // Playwright's WebKit does not expose the file part's content of an intercepted multipart
      // request (the part arrives empty in postDataBuffer); Chromium does — check it there.
      if (browserName === "chromium") expect(sent[0]).toContain("%PDF-1.4");
      await expect(org).toHaveURL(/\/meetings\/new/);
    } finally {
      await org.context().close();
    }
  });

  test("no scan button in a browser or in an app older than 1.2.0", async ({ browser }) => {
    for (const userAgent of [undefined, appUa("1.1.0")]) {
      const page = await pageAs(browser, "dd1", "bn", userAgent);
      try {
        await page.goto("/meetings/new");
        await expect(page.getByTestId("notice-field").locator('input[type="file"]')).toBeVisible();
        await expect(page.getByRole("button", { name: bn.notice.scan })).toHaveCount(0);
      } finally {
        await page.context().close();
      }
    }
  });
});

test.describe("v1.27 big notice photos", () => {
  test("a PNG over 5 MB becomes a JPEG under 5 MB; a PDF over 5 MB is still refused", async ({
    browser,
  }) => {
    const org = await pageAs(browser, "dd1");
    try {
      await org.goto("/meetings/new");
      const field = org.getByTestId("notice-field");
      const input = field.locator('input[type="file"]');
      const png = bigPng();
      expect(png.length).toBeGreaterThan(5 * 1024 * 1024);

      await input.setInputFiles({ name: "notice photo.png", mimeType: "image/png", buffer: png });
      await expect.poll(() => inputFile(org)).toMatchObject({ name: "notice photo.jpg", type: "image/jpeg" });
      const shrunk = await inputFile(org);
      expect(shrunk!.size).toBeLessThanOrEqual(5 * 1024 * 1024);
      await expect(field.getByRole("alert")).toHaveCount(0);
      await expect(field.getByText(bn.notice.shrinking)).toHaveCount(0);
      await expect(org.getByRole("button", { name: bn.noticeFill.button })).toBeVisible();
      // Long side 3000 px, ratio kept.
      const size = await input.evaluate(async (el: HTMLInputElement) => {
        const bitmap = await createImageBitmap(el.files![0]);
        return { width: bitmap.width, height: bitmap.height };
      });
      expect(size).toEqual({ width: 3000, height: 938 });

      // A PDF over 5 MB: the usual message, no fill button.
      const bigPdf = Buffer.concat([
        Buffer.from("%PDF-1.4\n", "latin1"),
        Buffer.alloc(5 * 1024 * 1024, 0x20),
        Buffer.from("\n%%EOF\n", "latin1"),
      ]);
      await input.setInputFiles({ name: "notice.pdf", mimeType: "application/pdf", buffer: bigPdf });
      await expect(field.getByRole("alert")).toHaveText(bn.notice.tooLarge);
      await expect(org.getByRole("button", { name: bn.noticeFill.button })).toHaveCount(0);
    } finally {
      await org.context().close();
    }
  });
});
