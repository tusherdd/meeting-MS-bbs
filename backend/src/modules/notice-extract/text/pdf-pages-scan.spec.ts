import sharp from 'sharp';
import { readPdfPageImages, readPdfText } from './pdf-pages';
import { fakeScanJpeg, scanPdf } from './scan-pdf.fixture-spec';
import { hasUsableBanglaText } from './text-quality';

/**
 * v1.27 part B (SPEC.md §6.12, §15): the Android app's camera scan sends several pages as an
 * image-only PDF (one JPEG per page). The OCR path must find no text layer and hand the page
 * images, in page order, to the OCR (the first MAX_PDF_PAGES = 2 pages carry the fields).
 */
describe('scanned multi-page PDFs (v1.27)', () => {
  jest.setTimeout(30_000);

  it('has no usable text layer, so the OCR path is taken', async () => {
    const pdf = await scanPdf([
      await fakeScanJpeg(1240, 1754),
      await fakeScanJpeg(1240, 1754),
    ]);
    const layer = await readPdfText(pdf);
    expect(layer.pages).toBe(2);
    expect(hasUsableBanglaText(layer.text)).toBe(false);
  });

  it('gives the embedded page images of the first two pages, in order, at full size', async () => {
    // Three pages of different sizes (≈ 150 / 145 / 135 DPI A4): only the first two are read.
    const pdf = await scanPdf([
      await fakeScanJpeg(1240, 1754),
      await fakeScanJpeg(1200, 1700),
      await fakeScanJpeg(1100, 1600),
    ]);
    const images = await readPdfPageImages(pdf);
    expect(images).toHaveLength(2);
    const sizes = await Promise.all(
      images.map(async (png) => {
        const meta = await sharp(png).metadata();
        return [meta.format, meta.width, meta.height];
      }),
    );
    expect(sizes).toEqual([
      ['png', 1240, 1754],
      ['png', 1200, 1700],
    ]);
  });

  it('reads grayscale JPEG pages and a 300 DPI A4 page', async () => {
    const pdf = await scanPdf([
      await fakeScanJpeg(2480, 3508, { gray: true, quality: 75 }),
    ]);
    const [png] = await readPdfPageImages(pdf);
    const meta = await sharp(png).metadata();
    expect([meta.width, meta.height]).toEqual([2480, 3508]);
    // Still a page: mostly white with dark lines (not an empty or inverted image).
    const stats = await sharp(png).grayscale().stats();
    expect(stats.channels[0].min).toBeLessThan(80);
    expect(stats.channels[0].max).toBeGreaterThan(200);
    expect(stats.channels[0].mean).toBeGreaterThan(150);
  });
});
