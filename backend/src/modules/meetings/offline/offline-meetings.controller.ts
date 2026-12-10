import { Controller, Get, Header } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { AuthUser } from '../../../common/types/auth-user';
import { OfflineMeetingsResponseDto } from './offline-meetings.dto';
import { OfflineMeetingsService } from './offline-meetings.service';

/** v1.27 part C (SPEC.md §15): data for the Android app's offline meeting view. */
@ApiTags('Me')
@ApiBearerAuth()
@Controller('me')
export class OfflineMeetingsController {
  constructor(private readonly offline: OfflineMeetingsService) {}

  @Get('offline-meetings')
  // Personal data: never kept by a proxy or the browser cache.
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary: "My meetings for the Android app's offline view",
    description:
      'The meetings I am one of the people of (organizer, chair or member), from 7 days ago to 30 days ' +
      'ahead (Asia/Dhaka days); cancelled ones only from today on. At most 200 (upcoming first). Compact ' +
      'fields; people with name and designation only (no phone, no email). Same login and rate limit as ' +
      'every route.',
  })
  @ApiOkResponse({ type: OfflineMeetingsResponseDto })
  @ApiUnauthorizedResponse({ description: 'Not logged in' })
  get(@CurrentUser() user: AuthUser): Promise<OfflineMeetingsResponseDto> {
    return this.offline.forUser(user);
  }
}
