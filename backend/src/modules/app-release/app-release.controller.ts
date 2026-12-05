import { Controller, Get, Header, Res, StreamableFile } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import {
  APK_FILE_NAME,
  APK_MIME,
  AppReleaseService,
} from './app-release.service';
import { AndroidVersionResponseDto } from './dto/android-version-response.dto';

/** v1.25 part 2 (SPEC.md §15): the published Android app. Public, normal per-IP rate limit. */
@ApiTags('App')
@Public()
@Controller('app')
export class AppReleaseController {
  constructor(private readonly release: AppReleaseService) {}

  @Get('android-version')
  @Header('Cache-Control', 'no-cache')
  @ApiOperation({
    summary: 'Published Android app version (public)',
    description:
      'Read by the app (update check) and the /app page. From ANDROID_APP_* in .env; 404 when ' +
      'ANDROID_APP_VERSION_CODE is unset or bbs-meeting.apk is missing in APP_DOWNLOADS_DIR.',
  })
  @ApiOkResponse({ type: AndroidVersionResponseDto })
  @ApiNotFoundResponse({ description: 'The app is not published' })
  @ApiTooManyRequestsResponse({ description: 'Rate limit exceeded' })
  androidVersion(): Promise<AndroidVersionResponseDto> {
    return this.release.androidVersion();
  }

  @Get('android.apk')
  @ApiOperation({
    summary: 'Download the Android app (public)',
    description:
      'Streams APP_DOWNLOADS_DIR/bbs-meeting.apk (fixed name, no path from the request). ' +
      '404 when the app is not published.',
  })
  @ApiProduces(APK_MIME)
  @ApiOkResponse({ description: 'The APK file' })
  @ApiNotFoundResponse({ description: 'The app is not published' })
  @ApiTooManyRequestsResponse({ description: 'Rate limit exceeded' })
  async androidApk(
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { size, stream } = await this.release.openApk();
    res.setHeader('Content-Type', APK_MIME);
    res.setHeader('Content-Length', String(size));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${APK_FILE_NAME}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-cache');
    return new StreamableFile(stream);
  }
}
