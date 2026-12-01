import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { SETTINGS_MESSAGES } from '../settings.messages';
import {
  NOTICE_EXTRACTION_METHODS,
  STORAGE_LIMIT_GB_MAX,
  STORAGE_LIMIT_GB_MIN,
  STORAGE_WARNING_PERCENT_MAX,
  STORAGE_WARNING_PERCENT_MIN,
  type NoticeExtractionMethod,
} from '../settings.types';

/** GET / PATCH /admin/settings response. */
export class AppSettingsDto {
  @ApiProperty({
    enum: NOTICE_EXTRACTION_METHODS,
    example: 'OCR',
    description:
      'How "fill the meeting form from the notice" reads the notice: OCR (local, default) or AI (Anthropic).',
  })
  noticeExtractionMethod!: NoticeExtractionMethod;

  @ApiProperty({
    example: false,
    description:
      'true when ANTHROPIC_API_KEY is set on the server (the AI option can be chosen). The key itself is never returned.',
  })
  aiAvailable!: boolean;

  @ApiProperty({
    example: 100,
    minimum: STORAGE_LIMIT_GB_MIN,
    maximum: STORAGE_LIMIT_GB_MAX,
    description:
      'v1.23: storage limit for meeting files (notice, other attachments, minutes) in GB (1 GB = 1024³ bytes). Default 100.',
  })
  storageLimitGb!: number;

  @ApiProperty({
    example: 80,
    minimum: STORAGE_WARNING_PERCENT_MIN,
    maximum: STORAGE_WARNING_PERCENT_MAX,
    description:
      'v1.23: the admins are warned (at most once per day) when the used space reaches this percent of the limit. Default 80.',
  })
  storageWarningPercent!: number;

  @ApiProperty({
    example: true,
    description:
      'v1.23: the nightly job (02:00 Asia/Dhaka) removes the oldest files of completed / cancelled meetings while the used space is above the limit. Default true.',
  })
  storageCleanupEnabled!: boolean;
}

/** PATCH /admin/settings body: every field optional, at least one (400 otherwise). */
export class UpdateAppSettingsDto {
  @ApiPropertyOptional({ enum: NOTICE_EXTRACTION_METHODS, example: 'AI' })
  @IsOptional()
  @IsIn(NOTICE_EXTRACTION_METHODS, { message: SETTINGS_MESSAGES.methodInvalid })
  noticeExtractionMethod?: NoticeExtractionMethod;

  @ApiPropertyOptional({
    example: 100,
    minimum: STORAGE_LIMIT_GB_MIN,
    maximum: STORAGE_LIMIT_GB_MAX,
    description: 'v1.23: whole GB, 1–10000.',
  })
  @IsOptional()
  @IsInt({ message: SETTINGS_MESSAGES.storageLimitInvalid })
  @Min(STORAGE_LIMIT_GB_MIN, { message: SETTINGS_MESSAGES.storageLimitInvalid })
  @Max(STORAGE_LIMIT_GB_MAX, { message: SETTINGS_MESSAGES.storageLimitInvalid })
  storageLimitGb?: number;

  @ApiPropertyOptional({
    example: 80,
    minimum: STORAGE_WARNING_PERCENT_MIN,
    maximum: STORAGE_WARNING_PERCENT_MAX,
    description: 'v1.23: whole percent, 1–100.',
  })
  @IsOptional()
  @IsInt({ message: SETTINGS_MESSAGES.storageWarningInvalid })
  @Min(STORAGE_WARNING_PERCENT_MIN, {
    message: SETTINGS_MESSAGES.storageWarningInvalid,
  })
  @Max(STORAGE_WARNING_PERCENT_MAX, {
    message: SETTINGS_MESSAGES.storageWarningInvalid,
  })
  storageWarningPercent?: number;

  @ApiPropertyOptional({ example: true, description: 'v1.23: on / off.' })
  @IsOptional()
  @IsBoolean({ message: SETTINGS_MESSAGES.storageCleanupInvalid })
  storageCleanupEnabled?: boolean;
}
