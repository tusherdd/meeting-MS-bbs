import { Controller, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/enums/user-role.enum';
import { StoragePreviewDto, StorageUsageDto } from './dto/storage.dto';
import { StorageService } from './storage.service';

/** Storage limit of meeting files (v1.23 part 1, SPEC.md §6.14). ADMIN / SUPER_ADMIN only. */
@ApiTags('Admin')
@ApiBearerAuth()
@Roles(UserRole.ADMIN)
@Controller('admin/settings/storage')
export class StorageController {
  constructor(private readonly service: StorageService) {}

  @Get()
  @ApiOperation({
    summary: 'Storage usage of meeting files (ADMIN)',
    description:
      'Used bytes, limit, file count, percent, warning threshold and whether the automatic cleanup is on. The settings themselves are changed with PATCH /admin/settings.',
  })
  @ApiOkResponse({ type: StorageUsageDto })
  @ApiForbiddenResponse({ description: 'Not an admin' })
  usage(): Promise<StorageUsageDto> {
    return this.service.usage();
  }

  @Get('preview')
  @ApiOperation({
    summary: 'Preview the next storage cleanup (ADMIN)',
    description:
      'How many files and how many bytes the next nightly run (02:00 Asia/Dhaka) WOULD remove: oldest uploads of completed / cancelled meetings until the used space is within the limit. Nothing is deleted.',
  })
  @ApiOkResponse({ type: StoragePreviewDto })
  @ApiForbiddenResponse({ description: 'Not an admin' })
  preview(): Promise<StoragePreviewDto> {
    return this.service.preview();
  }
}
