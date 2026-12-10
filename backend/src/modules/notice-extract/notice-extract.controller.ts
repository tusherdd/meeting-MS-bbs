import {
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { hours, Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AppRequest, AuthUser } from '../../common/types/auth-user';
import { NoticeUploadErrorsInterceptor } from '../notices/notice-upload-errors.interceptor';
import {
  NoticeExtractResponseDto,
  NoticeExtractUploadDto,
} from './dto/notice-extract.dto';
import {
  NoticeExtractService,
  type IncomingExtractFile,
} from './notice-extract.service';

/** At most 20 extractions per user per day (OCR is heavy). */
const EXTRACT_THROTTLE = { default: { limit: 20, ttl: hours(24) } };

/** "Fill the meeting form from the notice" (v1.21, SPEC.md §6.12). */
@ApiTags('Meeting notice')
@ApiBearerAuth()
@Controller('meetings')
export class NoticeExtractController {
  constructor(private readonly service: NoticeExtractService) {}

  @Throttle(EXTRACT_THROTTLE)
  @Post('notice-extract')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(NoticeUploadErrorsInterceptor, FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: NoticeExtractUploadDto })
  @ApiOperation({
    summary:
      'Read a meeting notice and return the form fields (nothing is stored)',
    description:
      'For the create and edit forms. Same file rules as the notice upload (PDF, JPEG, PNG; ' +
      'checked by the bytes; max 5 MB; v1.22: no DOCX). The file is processed in memory and dropped; no ' +
      'meeting is created. PDF: the text layer, or OCR of pages 1–3 (v1.27; no new page after ~100 s, warning OCR_PAGES_SKIPPED) when it holds no real Bangla text ' +
      '(scans, Bijoy fonts); images: OCR (local tesseract.js, ben+eng). When the admin setting ' +
      'noticeExtractionMethod is AI (v1.21 part 2), ONLY the notice is sent to Anthropic (strict JSON); on any AI ' +
      'error the local OCR is used and warnings contain AI_FALLBACK; `method` says which one read it. The same ' +
      'file is not sent twice within an hour (cache by sha256). Officers are matched on the server ' +
      '(active officers only, never SUPER_ADMIN; the officer list is never sent anywhere). Fields not found are ' +
      'null. Every officer and admin, not SUPER_ADMIN. 20 per user per day. Audited (NOTICE_EXTRACTED: method, ' +
      'success, duration, AI latency and token counts).',
  })
  @ApiOkResponse({ type: NoticeExtractResponseDto })
  @ApiBadRequestResponse({
    description:
      'No file, wrong type (anything but PDF, JPEG, PNG), unreadable',
  })
  @ApiForbiddenResponse({ description: 'SUPER_ADMIN (system account)' })
  @ApiPayloadTooLargeResponse({ description: 'File larger than 5 MB' })
  @ApiUnprocessableEntityResponse({
    description: 'The file could not be read (e.g. a broken PDF)',
  })
  @ApiTooManyRequestsResponse({ description: 'More than 20 extractions today' })
  extract(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: IncomingExtractFile | undefined,
    @Req() req: AppRequest,
  ): Promise<NoticeExtractResponseDto> {
    return this.service.extract(user, file, req.ip ?? null);
  }
}
