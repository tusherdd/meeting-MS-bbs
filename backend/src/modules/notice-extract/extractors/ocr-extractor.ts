import { Injectable, Logger } from '@nestjs/common';
import type { ExtractWarning, NoticeExtraction } from '../notice-extract.types';
import { OcrEngineService } from '../ocr/ocr-engine.service';
import { parseNotice } from '../parse/notice-parser';
import { warning } from '../parse/notice-warnings';
import { readPdfPageImages, readPdfText } from '../text/pdf-pages';
import { hasUsableBanglaText } from '../text/text-quality';
import type { NoticeExtractor, NoticeFileInput } from './notice-extractor';

/**
 * v1.27 part B: no new page is started once the extraction has used this long, so a request never
 * reaches the 180 s proxy timeout (IIS / nginx, README §4.7): at most ~100 s + one page (≤ 60 s,
 * OCR_PAGE_TIMEOUT_MS). The first page is always read.
 */
export const OCR_TIME_BUDGET_MS = 100_000;

/** Where the text came from (only for the caller's diagnostics, never stored). */
type TextSource = 'PDF_TEXT' | 'OCR';

/**
 * The local extractor (v1.21, SPEC.md §6.12): no network, no system tools.
 * - PDF: the text layer if it holds real Bangla text, otherwise OCR of pages 1–3 (v1.27: was 1–2),
 *   stopping early when the time budget is used up (warning OCR_PAGES_SKIPPED);
 * - JPEG / PNG: OCR.
 * (v1.22: DOCX notices are refused at upload, so there is no DOCX text reader any more.)
 * Then the fixed-format parser. The text is never logged or stored.
 */
@Injectable()
export class OcrExtractor implements NoticeExtractor {
  readonly method = 'OCR' as const;
  private readonly logger = new Logger(OcrExtractor.name);

  constructor(private readonly ocr: OcrEngineService) {}

  async extract(file: NoticeFileInput): Promise<NoticeExtraction> {
    const startedAt = file.startedAt ?? Date.now();
    const { text, warnings } = await this.readText(file, startedAt);
    if (!text.trim()) warnings.push(warning('TEXT_EMPTY'));
    const parsed = parseNotice(text);
    return {
      method: this.method,
      fields: parsed.fields,
      chairText: parsed.chairText,
      participants: parsed.participants,
      signatoryText: parsed.signatoryText,
      headCount: parsed.headCount,
      warnings: [...warnings, ...parsed.warnings],
    };
  }

  private async readText(
    file: NoticeFileInput,
    startedAt: number,
  ): Promise<{ text: string; source: TextSource; warnings: ExtractWarning[] }> {
    if (file.type === 'pdf') {
      const layer = await readPdfText(file.content);
      if (hasUsableBanglaText(layer.text))
        return { text: layer.text, source: 'PDF_TEXT', warnings: [] };
      const images = await readPdfPageImages(file.content);
      return this.ocrImages(images, startedAt);
    }
    return this.ocrImages([file.content], startedAt);
  }

  private async ocrImages(
    images: Buffer[],
    startedAt: number,
  ): Promise<{ text: string; source: TextSource; warnings: ExtractWarning[] }> {
    const warnings: ExtractWarning[] = [warning('OCR_USED')];
    const parts: string[] = [];
    for (const [index, image] of images.entries()) {
      const elapsed = Date.now() - startedAt;
      if (index > 0 && elapsed >= OCR_TIME_BUDGET_MS) {
        const skipped = images.length - index;
        // Counts and time only: never the content.
        this.logger.warn(
          `OCR time budget used (${Math.round(elapsed / 1000)} s): read ${index} page(s), skipped ${skipped}`,
        );
        warnings.push(warning('OCR_PAGES_SKIPPED'));
        break;
      }
      try {
        parts.push(await this.ocr.recognize(image));
      } catch (err) {
        // Only the error type: never the content.
        this.logger.warn(
          `OCR page failed: ${err instanceof Error ? err.name : 'unknown'}`,
        );
        warnings.push(warning('OCR_PAGE_FAILED'));
      }
    }
    return { text: parts.join('\n'), source: 'OCR', warnings };
  }
}
