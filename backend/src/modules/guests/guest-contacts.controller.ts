import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import {
  ApiPaginatedResponse,
  type PaginatedResponseDto,
} from '../../common/dto/paginated-response.dto';
import { ParseIdPipe } from '../../common/pipes/parse-id.pipe';
import type { AppRequest, AuthUser } from '../../common/types/auth-user';
import { UserRole } from '../users/enums/user-role.enum';
import {
  GuestContactDto,
  GuestContactQueryDto,
  GuestSuggestionDto,
  GuestSuggestQueryDto,
  MergeGuestContactsDto,
  UpdateGuestContactDto,
} from './dto/guest-contact.dto';
import { GuestContactsService } from './guest-contacts.service';

/**
 * The guest directory "অতিথি তালিকা" (v1.24 part 3, SPEC.md §6.15). Entries are created by the
 * meetings (a guest added to a meeting); admins search, edit, merge and delete them.
 */
@ApiTags('Guest directory')
@ApiBearerAuth()
@Controller('guest-contacts')
export class GuestContactsController {
  constructor(private readonly guests: GuestContactsService) {}

  @Get('suggest')
  @ApiOperation({
    summary:
      'Autocomplete for the guest fields of the meeting form (any logged-in user; email and phone only for admins)',
  })
  @ApiOkResponse({ type: [GuestSuggestionDto] })
  suggest(
    @Query() query: GuestSuggestQueryDto,
    @CurrentUser() user: AuthUser,
  ): Promise<GuestSuggestionDto[]> {
    return this.guests.suggest(user, query);
  }

  @Roles(UserRole.ADMIN)
  @Get()
  @ApiOperation({ summary: 'Search the guest directory (ADMIN)' })
  @ApiPaginatedResponse(GuestContactDto)
  @ApiForbiddenResponse({ description: 'Not an admin' })
  list(
    @Query() query: GuestContactQueryDto,
  ): Promise<PaginatedResponseDto<GuestContactDto>> {
    return this.guests.list(query);
  }

  @Roles(UserRole.ADMIN)
  @Post('merge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Merge two entries: the meetings of removeId move to keepId, then removeId is deleted (ADMIN)',
  })
  @ApiOkResponse({ type: GuestContactDto })
  @ApiBadRequestResponse({ description: 'The same entry twice' })
  @ApiNotFoundResponse({ description: 'Entry not found' })
  @ApiForbiddenResponse({ description: 'Not an admin' })
  merge(
    @Body() dto: MergeGuestContactsDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AppRequest,
  ): Promise<GuestContactDto> {
    return this.guests.merge(user, dto, req.ip ?? null);
  }

  @Roles(UserRole.ADMIN)
  @Get(':id')
  @ApiOperation({ summary: 'One directory entry (ADMIN)' })
  @ApiOkResponse({ type: GuestContactDto })
  @ApiNotFoundResponse({ description: 'Entry not found' })
  @ApiForbiddenResponse({ description: 'Not an admin' })
  findOne(@Param('id', ParseIdPipe) id: string): Promise<GuestContactDto> {
    return this.guests.findOne(id);
  }

  @Roles(UserRole.ADMIN)
  @Patch(':id')
  @ApiOperation({
    summary:
      'Edit an entry (ADMIN). Past meetings keep their own copy and do not change.',
  })
  @ApiOkResponse({ type: GuestContactDto })
  @ApiBadRequestResponse({
    description: 'Validation error / nothing to change',
  })
  @ApiNotFoundResponse({ description: 'Entry not found' })
  @ApiForbiddenResponse({ description: 'Not an admin' })
  @ApiConflictResponse({ description: 'The email belongs to another entry' })
  update(
    @Param('id', ParseIdPipe) id: string,
    @Body() dto: UpdateGuestContactDto,
    @CurrentUser() user: AuthUser,
    @Req() req: AppRequest,
  ): Promise<GuestContactDto> {
    return this.guests.update(user, id, dto, req.ip ?? null);
  }

  @Roles(UserRole.ADMIN)
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Delete an entry (ADMIN). Meetings keep their guests (only the link is cleared).',
  })
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiNotFoundResponse({ description: 'Entry not found' })
  @ApiForbiddenResponse({ description: 'Not an admin' })
  async remove(
    @Param('id', ParseIdPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Req() req: AppRequest,
  ): Promise<void> {
    await this.guests.remove(user, id, req.ip ?? null);
  }
}
