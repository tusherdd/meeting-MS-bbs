import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiGoneResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { hours, Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  ApiPaginatedResponse,
  type PaginatedResponseDto,
} from '../../common/dto/paginated-response.dto';
import { ParseIdPipe } from '../../common/pipes/parse-id.pipe';
import type { AppRequest, AuthUser } from '../../common/types/auth-user';
import { MeetingSummaryDto } from '../meetings/dto/meeting-response.dto';
import { DOCX_MIME, fileDisposition } from './decision-file';
import { MAX_DECISION_FILES_PER_REQUEST } from './decision-rules';
import { DecisionUploadErrorsInterceptor } from './decision-upload-errors.interceptor';
import { DecisionsService, type IncomingFile } from './decisions.service';
import {
  DecisionDetailDto,
  DecisionDownloadQueryDto,
  DecisionListQueryDto,
  DecisionSummaryDto,
  DecisionUploadDto,
} from './dto/decision.dto';

/** Uploads are counted per user: at most 30 upload requests per hour. */
const UPLOAD_THROTTLE = { default: { limit: 30, ttl: hours(1) } };

/** Meeting minutes "সভা কার্যবিবরণী" (v1.11 as decisions, renamed v1.13; SPEC.md §6.9). */
@ApiTags('Meeting minutes')
@ApiBearerAuth()
@Controller()
export class DecisionsController {
  constructor(private readonly decisions: DecisionsService) {}

  @Get('decisions/summary')
  @ApiOperation({
    summary:
      'Pending / Complete decision counts of the meetings I organize or chair (sidebar, dashboard)',
  })
  @ApiOkResponse({ type: DecisionSummaryDto })
  summary(@CurrentUser() user: AuthUser): Promise<DecisionSummaryDto> {
    return this.decisions.summary(user);
  }

  @Get('decisions')
  @ApiOperation({
    summary: 'Meetings by decision status',
    description:
      '`as=lead` (default): meetings I organize or chair, `status=PENDING|COMPLETE`. ' +
      '`as=member`: meetings where I am only a member and the decision is Pending. Cancelled meetings never appear.',
  })
  @ApiPaginatedResponse(MeetingSummaryDto)
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: DecisionListQueryDto,
  ): Promise<PaginatedResponseDto<MeetingSummaryDto>> {
    return this.decisions.list(user, query);
  }

  @Get('meetings/:id/decision')
  @ApiOperation({
    summary: 'Decision of a meeting: status, files and what I may do',
    description: "The meeting's people and admins.",
  })
  @ApiOkResponse({ type: DecisionDetailDto })
  @ApiForbiddenResponse({
    description: 'Not one of the meeting’s people / not an admin',
  })
  @ApiNotFoundResponse({ description: 'Meeting not found' })
  detail(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIdPipe) id: string,
  ): Promise<DecisionDetailDto> {
    return this.decisions.detail(user, id);
  }

  @Throttle(UPLOAD_THROTTLE)
  @Post('meetings/:id/decision/files')
  @UseInterceptors(
    DecisionUploadErrorsInterceptor,
    FilesInterceptor('files', MAX_DECISION_FILES_PER_REQUEST),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: DecisionUploadDto })
  @ApiOperation({
    summary:
      'Upload one decision file (organizer, chair, members; after the start)',
    description:
      'Exactly ONE file per request (v1.22.1; send several files one after another). ' +
      'PDF, JPEG or PNG only (v1.22: no DOCX), checked by their bytes; max 5 MB, max 10 per meeting. Image ' +
      'metadata is removed. Not before the start, never for cancelled meetings. Organizer and chair ' +
      '(not the uploader) get a bell notification. Audited per file.',
  })
  @ApiCreatedResponse({ type: DecisionDetailDto })
  @ApiBadRequestResponse({
    description:
      'No file, more than one file in the request, wrong type, unreadable, meeting already has 10 files',
  })
  @ApiForbiddenResponse({
    description: 'Not the organizer / chair / a member (admins cannot upload)',
  })
  @ApiConflictResponse({ description: 'Meeting cancelled or not started yet' })
  @ApiPayloadTooLargeResponse({ description: 'A file is larger than 5 MB' })
  upload(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIdPipe) id: string,
    @UploadedFiles() files: IncomingFile[] | undefined,
    @Req() req: AppRequest,
  ): Promise<DecisionDetailDto> {
    return this.decisions.upload(user, id, files, req.ip ?? null);
  }

  @Get('meetings/:id/decision/files/:fileId')
  @ApiGoneResponse({
    description:
      'v1.23: the file was removed by the storage cleanup to free space (FILE_REMOVED_FOR_STORAGE)',
  })
  @ApiOperation({
    summary:
      'Download or show one minutes file (PDF / image inline, an old DOCX as attachment)',
    description:
      "The meeting's people and admins. Sent with nosniff, no-store and a safe Content-Disposition. v1.17: PDF and images always inline, a DOCX always an attachment; ?inline is accepted but no longer needed.",
  })
  @ApiProduces('application/pdf', DOCX_MIME, 'image/jpeg', 'image/png')
  @ApiOkResponse({
    description: 'The file',
    content: {
      'application/pdf': { schema: { type: 'string', format: 'binary' } },
      [DOCX_MIME]: { schema: { type: 'string', format: 'binary' } },
      'image/jpeg': { schema: { type: 'string', format: 'binary' } },
      'image/png': { schema: { type: 'string', format: 'binary' } },
    },
  })
  @ApiForbiddenResponse({
    description: 'Not one of the meeting’s people / not an admin',
  })
  @ApiNotFoundResponse({ description: 'Meeting or file not found' })
  async download(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIdPipe) id: string,
    @Param('fileId', ParseIdPipe) fileId: string,
    // Kept so old ?inline=true links stay valid; the type alone decides (v1.17).
    @Query() _query: DecisionDownloadQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { file, stream } = await this.decisions.download(user, id, fileId);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Length', String(file.size));
    res.setHeader(
      'Content-Disposition',
      // v1.17: PDF / images inline, a DOCX always an attachment (whatever ?inline says).
      fileDisposition(file.originalName, file.mime, 'meeting-minutes'),
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(stream);
  }

  @Delete('meetings/:id/decision/files/:fileId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a decision file (uploader, organizer or chair)',
    description:
      'Deleting the last file makes the decision Pending again. Audited.',
  })
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiForbiddenResponse({ description: 'Not the uploader, organizer or chair' })
  @ApiNotFoundResponse({ description: 'Meeting or file not found' })
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIdPipe) id: string,
    @Param('fileId', ParseIdPipe) fileId: string,
    @Req() req: AppRequest,
  ): Promise<void> {
    await this.decisions.remove(user, id, fileId, req.ip ?? null);
  }
}
