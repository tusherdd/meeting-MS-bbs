import sharp from 'sharp';
import { processDecisionFile } from '../../decisions/decision-file';
import type { OcrEngineService } from '../ocr/ocr-engine.service';
import { fakeScanJpeg, scanPdf } from '../text/scan-pdf.fixture-spec';
import { OCR_TIME_BUDGET_MS, OcrExtractor } from './ocr-extractor';

/**
 * v1.27 part B (SPEC.md §6.12, §15): the files the Android app's camera scan produces go through the
 * normal notice checks and the local OCR — one page as a JPEG, several pages as an image-only PDF.
 * The OCR engine is a stub (tesseract itself: ocr-engine.service.spec.ts); the text it "reads" is a
 * short synthetic notice (no real names).
 */
const PAGE_1 = [
  'সভার নোটিশ',
  'পরীক্ষা উইং এর একটি সভা অনুষ্ঠিত হবে।',
  'সভাপতি ঃ জনাব পরীক্ষক, পরিচালক',
  'তারিখ  :  ১২/১১/২০২৬',
  'সময় : বিকাল ৩.৩০ ঘটিকা',
  'স্থান: সভাকক্ষ',
].join('\n');
const PAGE_2 = ['বিতরণ :', '০১। পরিচালক, পরীক্ষা উইং'].join('\n');

function stubOcr(pages: string[]) {
  const recognize = jest.fn<Promise<string>, [Buffer]>();
  for (const text of pages) recognize.mockResolvedValueOnce(text);
  const extractor = new OcrExtractor({
    recognize,
  } as unknown as OcrEngineService);
  return { extractor, recognize };
}

describe('OcrExtractor with scanned notices (v1.27)', () => {
  jest.setTimeout(30_000);

  it('a multi-page scan PDF: each of the first three pages is OCR-read, the text joined in order', async () => {
    const upload = await scanPdf([
      await fakeScanJpeg(1240, 1754),
      await fakeScanJpeg(1240, 1754),
      await fakeScanJpeg(1240, 1754),
    ]);
    // The same checks as every notice upload: accepted as a PDF, stored unchanged.
    const file = await processDecisionFile(upload);
    expect(file.type).toBe('pdf');
    expect(file.content.equals(upload)).toBe(true);

    const { extractor, recognize } = stubOcr([PAGE_1, PAGE_2, '']);
    const result = await extractor.extract({
      type: 'pdf',
      content: file.content,
    });

    expect(recognize).toHaveBeenCalledTimes(3);
    expect(result.warnings.map((w) => w.code)).not.toContain(
      'OCR_PAGES_SKIPPED',
    );
    for (const [image] of recognize.mock.calls) {
      const meta = await sharp(image).metadata();
      expect([meta.width, meta.height]).toEqual([1240, 1754]);
    }
    expect(result.method).toBe('OCR');
    expect(result.warnings.map((w) => w.code)).toContain('OCR_USED');
    expect(result.fields.venue).toBe('সভাকক্ষ');
    expect(result.fields.date).toBe('2026-11-12');
    expect(result.fields.startTime).toBe('15:30');
  });

  it('a one-page scan JPEG: re-encoded without metadata, then OCR-read once', async () => {
    const upload = await fakeScanJpeg(2480, 3508, { quality: 85 });
    const file = await processDecisionFile(upload);
    expect(file.type).toBe('jpeg');
    expect(file.mime).toBe('image/jpeg');

    const { extractor, recognize } = stubOcr([PAGE_1]);
    const result = await extractor.extract({
      type: 'jpeg',
      content: file.content,
    });

    expect(recognize).toHaveBeenCalledTimes(1);
    const meta = await sharp(recognize.mock.calls[0][0]).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual([
      'jpeg',
      2480,
      3508,
    ]);
    expect(result.fields.venue).toBe('সভাকক্ষ');
  });

  it('a page the OCR cannot read is reported; the other page is still used', async () => {
    const pdf = await scanPdf([
      await fakeScanJpeg(1240, 1754),
      await fakeScanJpeg(1240, 1754),
    ]);
    const recognize = jest
      .fn<Promise<string>, [Buffer]>()
      .mockResolvedValueOnce(PAGE_1)
      .mockRejectedValueOnce(new Error('OCR timeout'));
    const extractor = new OcrExtractor({
      recognize,
    } as unknown as OcrEngineService);
    const result = await extractor.extract({ type: 'pdf', content: pdf });
    const codes = result.warnings.map((w) => w.code);
    expect(codes).toContain('OCR_PAGE_FAILED');
    expect(result.fields.venue).toBe('সভাকক্ষ');
  });

  describe('time guard (v1.27): no new page after ~100 s', () => {
    afterEach(() => jest.restoreAllMocks());

    it('the budget is 100 s: with one more page (≤ 60 s) still under the 180 s proxy timeout', () => {
      expect(OCR_TIME_BUDGET_MS).toBe(100_000);
    });

    it('stops before page 3 when pages 1–2 used up the budget; warns and logs counts only', async () => {
      const pdf = await scanPdf([
        await fakeScanJpeg(1240, 1754),
        await fakeScanJpeg(1240, 1754),
        await fakeScanJpeg(1240, 1754),
      ]);
      let clock = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => clock);
      const recognize = jest.fn((): Promise<string> => {
        clock += 51_000; // each page takes 51 s: 102 s after two pages (a 120 s guard would read page 3)
        return Promise.resolve(
          recognize.mock.calls.length === 1 ? PAGE_1 : PAGE_2,
        );
      });
      const extractor = new OcrExtractor({
        recognize,
      } as unknown as OcrEngineService);
      const warn = jest
        .spyOn(
          (extractor as unknown as { logger: { warn: () => void } }).logger,
          'warn',
        )
        .mockImplementation(() => undefined);

      const result = await extractor.extract({
        type: 'pdf',
        content: pdf,
        startedAt: clock,
      });

      expect(recognize).toHaveBeenCalledTimes(2);
      expect(result.warnings.map((w) => w.code)).toContain('OCR_PAGES_SKIPPED');
      expect(result.fields.venue).toBe('সভাকক্ষ');
      expect(warn).toHaveBeenCalledWith(
        'OCR time budget used (102 s): read 2 page(s), skipped 1',
      );
    });

    it('counts the time spent before the OCR (a failed AI attempt): only page 1 is read', async () => {
      const pdf = await scanPdf([
        await fakeScanJpeg(1240, 1754),
        await fakeScanJpeg(1240, 1754),
      ]);
      const { extractor, recognize } = stubOcr([PAGE_1, PAGE_2]);
      const result = await extractor.extract({
        type: 'pdf',
        content: pdf,
        startedAt: Date.now() - OCR_TIME_BUDGET_MS,
      });
      // The first page is always read.
      expect(recognize).toHaveBeenCalledTimes(1);
      expect(result.warnings.map((w) => w.code)).toContain('OCR_PAGES_SKIPPED');
    });
  });
});
