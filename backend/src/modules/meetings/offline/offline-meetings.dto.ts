import { ApiProperty } from '@nestjs/swagger';
import { MeetingStatus } from '../enums/meeting-status.enum';

/** A person in the offline copy: name and designation only (no phone, no email, no id). */
export class OfflinePersonDto {
  @ApiProperty({ example: 'মোঃ রফিকুল ইসলাম', description: 'Bangla name' })
  name!: string;

  @ApiProperty({
    example: 'উপপরিচালক',
    nullable: true,
    type: String,
    description: 'Bangla designation, or null',
  })
  designation!: string | null;
}

/** One meeting in the app's offline copy (v1.27 part C, SPEC.md §15). */
export class OfflineMeetingDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'মাসিক সমন্বয় সভা' })
  title!: string;

  @ApiProperty({
    example: '2026-12-15',
    description: 'Start date in Asia/Dhaka (YYYY-MM-DD)',
  })
  date!: string;

  @ApiProperty({
    example: '10:30',
    description: 'Start time in Asia/Dhaka (HH:mm)',
  })
  startTime!: string;

  @ApiProperty({
    example: '11:15',
    description: 'End time in Asia/Dhaka (HH:mm)',
  })
  endTime!: string;

  @ApiProperty({ example: 'সম্মেলন কক্ষ', nullable: true, type: String })
  venue!: string | null;

  @ApiProperty({ enum: MeetingStatus })
  status!: MeetingStatus;

  @ApiProperty({
    type: OfflinePersonDto,
    nullable: true,
    description: 'The chair (an officer or a guest), or null',
  })
  chair!: OfflinePersonDto | null;

  @ApiProperty({ type: OfflinePersonDto })
  organizer!: OfflinePersonDto;

  @ApiProperty({
    type: [OfflinePersonDto],
    description:
      'Members (officers, then guests) without the organizer and the chair',
  })
  members!: OfflinePersonDto[];

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The agenda, cut to 600 characters ("…" at the end when cut)',
  })
  agenda!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}

export class OfflineMeetingsResponseDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'Whose copy this is: the app clears its copy when another user logs in',
  })
  userId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  generatedAt!: Date;

  @ApiProperty({
    example: '2026-12-03',
    description: 'First day included (Asia/Dhaka): 7 days ago',
  })
  from!: string;

  @ApiProperty({
    example: '2026-01-09',
    description: 'Last day included (Asia/Dhaka): 30 days ahead',
  })
  to!: string;

  @ApiProperty({
    description:
      'More than 200 meetings in the window: the oldest past ones were left out',
  })
  truncated!: boolean;

  @ApiProperty({ type: [OfflineMeetingDto], description: 'Ordered by start' })
  meetings!: OfflineMeetingDto[];
}
