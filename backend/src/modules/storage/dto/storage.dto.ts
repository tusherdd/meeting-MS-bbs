import { ApiProperty } from '@nestjs/swagger';

/** GET /admin/settings/storage (v1.23 part 1, SPEC.md §6.14). */
export class StorageUsageDto {
  @ApiProperty({
    example: 5368709120,
    description:
      'Bytes used by stored meeting files (notice, other attachments, minutes; not soft-deleted). Profile photos are not counted.',
  })
  usedBytes!: number;

  @ApiProperty({
    example: 107374182400,
    description: 'The limit in bytes (storageLimitGb × 1024³).',
  })
  limitBytes!: number;

  @ApiProperty({ example: 812, description: 'Number of stored meeting files.' })
  fileCount!: number;

  @ApiProperty({
    example: 5,
    description:
      'usedBytes in percent of the limit, one decimal (may be above 100).',
  })
  usedPercent!: number;

  @ApiProperty({
    example: 80,
    description: 'The warning threshold in percent.',
  })
  warningPercent!: number;

  @ApiProperty({ example: true, description: 'Automatic cleanup on / off.' })
  cleanupEnabled!: boolean;
}

/** GET /admin/settings/storage/preview: what the next cleanup run WOULD remove (nothing is deleted). */
export class StoragePreviewDto {
  @ApiProperty({
    example: true,
    description: 'Automatic cleanup on / off (off → the run removes nothing).',
  })
  cleanupEnabled!: boolean;

  @ApiProperty({ example: 110000000000 })
  usedBytes!: number;

  @ApiProperty({ example: 107374182400 })
  limitBytes!: number;

  @ApiProperty({
    example: 120,
    description:
      'Files the next run would remove (oldest first, completed / cancelled meetings only).',
  })
  fileCount!: number;

  @ApiProperty({ example: 2700000000, description: 'Bytes those files use.' })
  bytes!: number;

  @ApiProperty({
    example: 107300000000,
    description: 'Used bytes after that run.',
  })
  usedAfterBytes!: number;

  @ApiProperty({
    example: false,
    description:
      'Still above the limit after the run (the rest belongs to scheduled meetings, or cleanup is off).',
  })
  stillOverLimit!: boolean;
}
