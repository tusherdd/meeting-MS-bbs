import { describe, expect, it } from "vitest";
import { SHRINK_MAX_SIDE, SHRINK_QUALITIES, shrinkSize, shrunkName } from "@/lib/image-shrink";
import { NOTICE_MAX_BYTES, noticeFileAction, noticeFileProblem } from "@/lib/notice-file";

/** v1.27 part B (SPEC.md §6.8): big notice photos are made smaller in the browser. */
const file = (name: string, size: number) =>
  ({ name, size }) as unknown as File;

describe("notice file action (v1.27)", () => {
  it("a JPG / PNG over 5 MB is shrunk, a PDF over 5 MB is refused", () => {
    const big = NOTICE_MAX_BYTES + 1;
    expect(noticeFileAction(file("photo.jpg", big))).toBe("shrink");
    expect(noticeFileAction(file("photo.JPEG", big))).toBe("shrink");
    expect(noticeFileAction(file("scan.png", big))).toBe("shrink");
    expect(noticeFileAction(file("notice.pdf", big))).toBe("size");
    expect(noticeFileAction(file("notice.docx", 10))).toBe("type");
    expect(noticeFileAction(file("photo.jpg", NOTICE_MAX_BYTES))).toBe("ok");
    expect(noticeFileAction(file("notice.pdf", 10))).toBe("ok");
  });

  it("the attachments' check is unchanged (still refuses big photos)", () => {
    expect(noticeFileProblem(file("photo.jpg", NOTICE_MAX_BYTES + 1))).toBe("size");
  });
});

describe("shrink size and name", () => {
  it("long side at most 3000 px, ratio kept, never enlarged", () => {
    expect(SHRINK_MAX_SIDE).toBe(3000);
    expect(shrinkSize(4000, 3000)).toEqual({ width: 3000, height: 2250 });
    expect(shrinkSize(3024, 4032)).toEqual({ width: 2250, height: 3000 });
    expect(shrinkSize(2000, 1000)).toEqual({ width: 2000, height: 1000 });
    expect(shrinkSize(9000, 1)).toEqual({ width: 3000, height: 1 });
  });

  it("JPEG quality 0.85 first", () => {
    expect(SHRINK_QUALITIES[0]).toBe(0.85);
  });

  it("the result is always named .jpg", () => {
    expect(shrunkName("IMG_2041.PNG")).toBe("IMG_2041.jpg");
    expect(shrunkName("নোটিশ ছবি.jpeg")).toBe("নোটিশ ছবি.jpg");
    expect(shrunkName("a.b.jpg")).toBe("a.b.jpg");
    expect(shrunkName(".png")).toBe("notice.jpg");
  });
});
