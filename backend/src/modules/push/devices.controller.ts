import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle, minutes } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import {
  PushTestResponseDto,
  RegisterDeviceDto,
  UnregisterDeviceDto,
} from './dto/device.dto';
import { PushService } from './push.service';

/** The test push may be sent at most 5 times a minute per user. */
const TEST_THROTTLE = { default: { limit: 5, ttl: minutes(1) } };

/** v1.26 (SPEC.md §6.5, §8): the Android app's push token for the logged-in officer. */
@ApiTags('Devices')
@ApiBearerAuth()
@Controller('devices')
export class DevicesController {
  constructor(private readonly push: PushService) {}

  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Register this phone for push notifications',
    description:
      'Called by the Android app after login. A token known for another user is moved to me ' +
      '(shared phone / account switch).',
  })
  @ApiNoContentResponse({ description: 'Saved' })
  @ApiBadRequestResponse({
    description: 'Invalid token, platform or app version',
  })
  register(
    @CurrentUser() user: AuthUser,
    @Body() dto: RegisterDeviceDto,
  ): Promise<void> {
    return this.push.register(user.id, dto);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Forget this phone (logout in the app)',
    description:
      'Only my own token is removed; an unknown token is not an error.',
  })
  @ApiNoContentResponse({ description: 'Removed (or was not registered)' })
  @ApiBadRequestResponse({ description: 'Invalid token' })
  unregister(
    @CurrentUser() user: AuthUser,
    @Body() dto: UnregisterDeviceDto,
  ): Promise<void> {
    return this.push.unregister(user.id, dto.token);
  }

  @Post('test')
  @HttpCode(HttpStatus.OK)
  @Throttle(TEST_THROTTLE)
  @ApiOperation({
    summary: 'Send "পরীক্ষামূলক বিজ্ঞপ্তি" to my own phones',
    description:
      'For checking that push works on this phone. At most 5 per minute.',
  })
  @ApiOkResponse({ type: PushTestResponseDto })
  @ApiNotFoundResponse({ description: 'No phone is registered for me' })
  @ApiServiceUnavailableResponse({
    description: 'Push is not enabled on this server',
  })
  @ApiBadGatewayResponse({ description: 'Firebase did not accept the message' })
  @ApiTooManyRequestsResponse({ description: 'Rate limit exceeded' })
  sendTest(@CurrentUser() user: AuthUser): Promise<PushTestResponseDto> {
    return this.push.sendTest(user.id);
  }
}
