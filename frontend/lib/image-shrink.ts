/**
 * v1.27 part B (SPEC.md §6.8): a JPG / PNG over 5 MB chosen for the meeting notice is made smaller
 * in the browser before the upload instead of being refused: the long side at most 3000 px (≈ 250 DPI
 * on A4, still good for the OCR), JPEG quality 0.85, the photo's EXIF rotation applied. When that is
 * still too large, lower qualities are tried. The result is always a JPEG ("<name>.jpg").
 */
import { NOTICE_MAX_BYTES } from "@/lib/notice-file";

export const SHRINK_MAX_SIDE = 3000;
/** First 0.85 (owner request); lower only when the photo is still over the limit. */
export const SHRINK_QUALITIES = [0.85, 0.75, 0.65] as const;

/** The size the image is drawn at: long side ≤ maxSide, ratio kept, never enlarged. */
export function shrinkSize(
  width: number,
  height: number,
  maxSide: number = SHRINK_MAX_SIDE,
): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** "notice photo.PNG" → "notice photo.jpg". */
export function shrunkName(name: string): string {
  const stem = name.replace(/\.[^./\\]+$/, "");
  return `${stem || "notice"}.jpg`;
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/**
 * The smaller JPEG, or null when the browser cannot read the image or even the lowest quality is
 * over [maxBytes] (the field then shows the usual "at most 5 MB" message).
 */
export async function shrinkImage(file: File, maxBytes: number = NOTICE_MAX_BYTES): Promise<File | null> {
  let bitmap: ImageBitmap;
  try {
    // createImageBitmap needs no blob: URL (the CSP's img-src stays as it is).
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
  try {
    const { width, height } = shrinkSize(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    // A transparent PNG would turn black in a JPEG: paper is white.
    context.fillStyle = "white";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);
    for (const quality of SHRINK_QUALITIES) {
      const blob = await toJpeg(canvas, quality);
      if (blob && blob.size > 0 && blob.size <= maxBytes) {
        return new File([blob], shrunkName(file.name), { type: "image/jpeg", lastModified: Date.now() });
      }
    }
    return null;
  } finally {
    bitmap.close();
  }
}
