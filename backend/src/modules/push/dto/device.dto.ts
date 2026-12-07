import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';
import { PUSH_MESSAGES } from '../push.messages';

export const DEVICE_PLATFORMS = ['android'] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

/** FCM registration tokens: URL-safe base64 plus ":" ("<instance id>:<token>"), about 160 chars. */
const TOKEN_PATTERN = /^[A-Za-z0-9_:.-]+$/;

/** POST /devices (v1.26): the app registers its push token for the logged-in user. */
export class RegisterDeviceDto {
  @ApiProperty({
    description: 'Firebase Cloud Messaging registration token of this phone',
    example: 'dQw4w9WgXcQ:APA91bH...',
    minLength: 20,
    maxLength: 512,
  })
  @IsString({ message: PUSH_MESSAGES.tokenInvalid })
  @Length(20, 512, { message: PUSH_MESSAGES.tokenInvalid })
  @Matches(TOKEN_PATTERN, { message: PUSH_MESSAGES.tokenInvalid })
  token!: string;

  @ApiProperty({ enum: DEVICE_PLATFORMS, example: 'android' })
  @IsIn(DEVICE_PLATFORMS, { message: PUSH_MESSAGES.platformInvalid })
  platform!: DevicePlatform;

  @ApiPropertyOptional({
    description: 'App versionName, e.g. 1.0.2',
    example: '1.0.2',
    maxLength: 40,
  })
  @IsOptional()
  @IsString({ message: PUSH_MESSAGES.appVersionInvalid })
  @Length(1, 40, { message: PUSH_MESSAGES.appVersionInvalid })
  appVersion?: string;
}

/** DELETE /devices (v1.26): forget this phone (logout in the app). */
export class UnregisterDeviceDto {
  @ApiProperty({
    description: 'The token given to POST /devices',
    example: 'dQw4w9WgXcQ:APA91bH...',
  })
  @IsString({ message: PUSH_MESSAGES.tokenInvalid })
  @Length(20, 512, { message: PUSH_MESSAGES.tokenInvalid })
  @Matches(TOKEN_PATTERN, { message: PUSH_MESSAGES.tokenInvalid })
  token!: string;
}

/** POST /devices/test (v1.26). */
export class PushTestResponseDto {
  @ApiProperty({ example: 1, description: 'My registered phones' })
  devices!: number;

  @ApiProperty({
    example: 1,
    description: 'Phones Firebase accepted the message for',
  })
  sent!: number;
}
