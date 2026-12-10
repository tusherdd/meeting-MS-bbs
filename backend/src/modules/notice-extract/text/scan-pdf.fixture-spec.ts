/**
 * v1.27 part B test fixtures (no real notice, no personal data): synthetic "scanned pages" made with
 * sharp, and an image-only PDF laid out exactly like the Android app's scan
 * (mobile/lib/scan/scan_rules.dart `buildJpegPdf`): one JPEG per page (DCTDecode, no text layer),
 * each page A4 wide (595.28 pt) and as tall as the image's ratio.
 */
import sharp from 'sharp';

/** A white page with dark bars where text lines would be (grayscale or RGB JPEG). */
export async function fakeScanJpeg(
  width: number,
  height: number,
  options: { gray?: boolean; quality?: number } = {},
): Promise<Buffer> {
  const lines: sharp.OverlayOptions[] = [];
  const lineHeight = Math.max(8, Math.round(height / 60));
  for (
    let y = Math.round(height * 0.1);
    y < height * 0.9;
    y += lineHeight * 3
  ) {
    lines.push({
      input: {
        create: {
          width: Math.round(width * 0.7),
          height: lineHeight,
          channels: 3,
          background: { r: 30, g: 30, b: 30 },
        },
      },
      left: Math.round(width * 0.1),
      top: y,
    });
  }
  let image = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 250, g: 250, b: 250 },
    },
  }).composite(lines);
  if (options.gray) image = image.grayscale();
  return image.jpeg({ quality: options.quality ?? 85 }).toBuffer();
}

/** Width, height and colour components from the JPEG's frame header. */
export async function jpegSize(
  jpeg: Buffer,
): Promise<{ width: number; height: number; channels: number }> {
  const meta = await sharp(jpeg).metadata();
  return {
    width: meta.width ?? 0,
    height: meta.height ?? 0,
    channels: meta.channels ?? 3,
  };
}

/** The app's image-only PDF: one JPEG per page, no text layer. */
export async function scanPdf(pages: Buffer[]): Promise<Buffer> {
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let length = 0;
  const add = (chunk: Buffer | string) => {
    const b = typeof chunk === 'string' ? Buffer.from(chunk, 'latin1') : chunk;
    parts.push(b);
    length += b.length;
  };
  const begin = (id: number) => {
    offsets.push(length);
    add(`${id} 0 obj\n`);
  };
  const pageId = (n: number) => 3 + n * 3;

  add('%PDF-1.4\n%âãÏÓ\n');
  begin(1);
  add('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  begin(2);
  const kids = pages.map((_, n) => `${pageId(n)} 0 R`).join(' ');
  add(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\nendobj\n`);
  for (let n = 0; n < pages.length; n++) {
    const { width, height, channels } = await jpegSize(pages[n]);
    const w = 595.28;
    const h = (w * height) / width;
    begin(pageId(n));
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w.toFixed(2)} ${h.toFixed(2)}] ` +
        `/Resources << /XObject << /Im0 ${pageId(n) + 1} 0 R >> >> /Contents ${pageId(n) + 2} 0 R >>\nendobj\n`,
    );
    begin(pageId(n) + 1);
    add(
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
        `/ColorSpace ${channels === 1 ? '/DeviceGray' : '/DeviceRGB'} /BitsPerComponent 8 ` +
        `/Filter /DCTDecode /Length ${pages[n].length} >>\nstream\n`,
    );
    add(pages[n]);
    add('\nendstream\nendobj\n');
    const draw = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} 0 0 cm /Im0 Do Q`;
    begin(pageId(n) + 2);
    add(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream\nendobj\n`);
  }
  const xref = length;
  const count = offsets.length + 1;
  add(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (const offset of offsets)
    add(`${String(offset).padStart(10, '0')} 00000 n \n`);
  add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}
