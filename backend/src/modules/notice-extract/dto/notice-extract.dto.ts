import { ApiProperty } from '@nestjs/swagger';

/** Multipart body of POST /meetings/notice-extract (Swagger only; the file comes through multer). */
export class NoticeExtractUploadDto {
  @ApiProperty({
    type: 'string',
    format: 'binary',
    description:
      'The notice: PDF, JPEG or PNG, max 5 MB (same rules as the notice upload; v1.22: no DOCX).',
  })
  file!: unknown;
}

export class ExtractNamedRefDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'পরিচালক' })
  nameBn!: string;

  @ApiProperty({ example: 'Director' })
  nameEn!: string;
}

export class ExtractedFieldsDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'অর্থনৈতিক শুমারি ২০২৩ শীর্ষক প্রকল্পের ICT Support Team এর সভা',
  })
  title!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-11-10',
    description: 'Asia/Dhaka calendar date (YYYY-MM-DD)',
  })
  date!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '12:00',
    description: 'HH:mm, 24 h, Asia/Dhaka',
  })
  startTime!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '12:45',
    description: 'startTime + 45 minutes (the form default)',
  })
  endTime!: string | null;

  @ApiProperty({ type: String, nullable: true })
  venue!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The agenda; each "ক) খ)" item on its own line',
  })
  agenda!: string | null;
}

export class MatchedOfficerDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  nameBn!: string;

  @ApiProperty()
  nameEn!: string;

  @ApiProperty({ type: ExtractNamedRefDto, nullable: true })
  designation!: ExtractNamedRefDto | null;

  @ApiProperty({ type: ExtractNamedRefDto, nullable: true })
  wing!: ExtractNamedRefDto | null;
}

export class MatchCandidateDto {
  @ApiProperty({ type: MatchedOfficerDto })
  officer!: MatchedOfficerDto;

  @ApiProperty({
    example: 0.94,
    description: 'Name similarity 0..1 plus designation / wing boosts',
  })
  score!: number;

  @ApiProperty({
    description:
      'A designation of the officer (incl. additional charges) is in the line',
  })
  designationMatch!: boolean;

  @ApiProperty({ description: 'The officer’s wing is in the line' })
  wingMatch!: boolean;
}

/** The parsed parts of a line (for showing it and for "add as guest"). */
export class ParsedLineDto {
  @ApiProperty({
    example: 3,
    description: '1-based position in the distribution list',
  })
  line!: number;

  @ApiProperty({ description: 'The cleaned line' })
  text!: string;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;

  @ApiProperty({ type: String, nullable: true })
  designation!: string | null;

  @ApiProperty({ type: String, nullable: true })
  wing!: string | null;
}

export class SureParticipantDto extends ParsedLineDto {
  @ApiProperty({ type: MatchCandidateDto })
  match!: MatchCandidateDto;
}

/**
 * v1.24 (SPEC.md §6.15): a guest directory entry. Never the email or the phone: the form links the
 * entry by id and the server uses the stored address.
 */
export class MatchedGuestDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'পরিকল্পনা মন্ত্রণালয়ের একজন প্রতিনিধি' })
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  designation!: string | null;

  @ApiProperty({ type: String, nullable: true })
  organization!: string | null;
}

export class GuestCandidateDto {
  @ApiProperty({ type: MatchedGuestDto })
  guest!: MatchedGuestDto;

  @ApiProperty({ example: 0.93 })
  score!: number;
}

/** v1.24: a line matched "sure" with the guest directory (after the officers): added as a guest. */
export class SureGuestParticipantDto extends ParsedLineDto {
  @ApiProperty({ type: GuestCandidateDto })
  match!: GuestCandidateDto;
}

export class MaybeParticipantDto extends ParsedLineDto {
  @ApiProperty({
    type: [MatchCandidateDto],
    description:
      'Up to 3 officers, best first (v1.24: may be empty when only guests fit)',
  })
  candidates!: MatchCandidateDto[];

  @ApiProperty({
    type: [GuestCandidateDto],
    description:
      'v1.24: up to 3 guest directory entries ("<name> — অতিথি হিসেবে যোগ করুন"), best first',
  })
  guestCandidates!: GuestCandidateDto[];

  @ApiProperty({
    description:
      'v1.24: the line is sent only for arrangements (আপ্যায়ন, ব্যবস্থা গ্রহণ): a suggestion, never added automatically',
  })
  arrangement!: boolean;
}

export const UNMATCHED_REASONS = ['group', 'not-found', 'ambiguous'] as const;

export class UnmatchedParticipantDto extends ParsedLineDto {
  @ApiProperty({
    enum: UNMATCHED_REASONS,
    description:
      'group = "কর্মকর্তা (সকল)" etc.; not-found = no officer fits; ambiguous = a line without a name fits several officers',
  })
  reason!: (typeof UNMATCHED_REASONS)[number];
}

/**
 * v1.24: a group line ("সিস্টেম এনালিস্ট (সকল), কম্পিউটার উইং", "সকল উপপরিচালক", "<wing>-এর সকল কর্মকর্তা").
 * Never added automatically: the form offers "সবাইকে যোগ করুন (N জন)" with a list to untick.
 */
export class GroupParticipantDto extends ParsedLineDto {
  @ApiProperty({
    type: ExtractNamedRefDto,
    nullable: true,
    description: 'The group designation; null = every officer of the wing',
  })
  designationRef!: ExtractNamedRefDto | null;

  @ApiProperty({
    type: ExtractNamedRefDto,
    nullable: true,
    description: 'The group wing; null = the whole office',
  })
  wingRef!: ExtractNamedRefDto | null;

  @ApiProperty({
    type: [MatchedOfficerDto],
    description:
      'Active officers with that designation in that wing (additional charges included)',
  })
  members!: MatchedOfficerDto[];
}

export class ExtractedParticipantsDto {
  @ApiProperty({ type: [SureParticipantDto] })
  sure!: SureParticipantDto[];

  @ApiProperty({ type: [MaybeParticipantDto] })
  maybe!: MaybeParticipantDto[];

  @ApiProperty({ type: [UnmatchedParticipantDto] })
  unmatched!: UnmatchedParticipantDto[];

  @ApiProperty({
    type: [SureGuestParticipantDto],
    description:
      'v1.24: lines without an officer that match one guest directory entry for sure (the form adds them as guests)',
  })
  guestSure!: SureGuestParticipantDto[];

  @ApiProperty({
    type: [GroupParticipantDto],
    description:
      'v1.24: group lines with their members (never added automatically)',
  })
  groups!: GroupParticipantDto[];
}

export class ExtractedChairDto {
  @ApiProperty({ enum: ['sure', 'maybe', 'unmatched'] })
  status!: 'sure' | 'maybe' | 'unmatched';

  @ApiProperty({ description: 'The raw "সভাপতি" text (name + designation)' })
  text!: string;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;

  @ApiProperty({ type: String, nullable: true })
  designation!: string | null;

  @ApiProperty({
    type: MatchCandidateDto,
    nullable: true,
    description: 'Set when status = sure',
  })
  match!: MatchCandidateDto | null;

  @ApiProperty({
    type: [MatchCandidateDto],
    description: 'Set when status = maybe (up to 3)',
  })
  candidates!: MatchCandidateDto[];

  @ApiProperty({
    enum: UNMATCHED_REASONS,
    nullable: true,
    description:
      'Set when status = unmatched (then it may become a guest chair)',
  })
  reason!: (typeof UNMATCHED_REASONS)[number] | null;
}

export class ExtractWarningDto {
  @ApiProperty({ example: 'DATE_NOT_FOUND' })
  code!: string;

  @ApiProperty({ example: 'নোটিশে সভার তারিখ পাওয়া যায়নি।' })
  message!: string;
}

export class NoticeExtractResponseDto {
  @ApiProperty({
    enum: ['OCR', 'AI'],
    description: 'OCR = local text layer / OCR + parser (v1.21 part 1)',
  })
  method!: 'OCR' | 'AI';

  @ApiProperty({ type: ExtractedFieldsDto })
  fields!: ExtractedFieldsDto;

  @ApiProperty({
    type: ExtractedChairDto,
    nullable: true,
    description: 'null when the notice has no "সভাপতি" line',
  })
  chair!: ExtractedChairDto | null;

  @ApiProperty({
    type: ExtractedChairDto,
    nullable: true,
    description:
      'v1.24: the signatory of the notice (signature block), matched like the chair; a sure match is added as a member. Never the organizer.',
  })
  signatory!: ExtractedChairDto | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 40,
    description: 'v1.24: a head count named in the notice ("৪০ জনের")',
  })
  headCount!: number | null;

  @ApiProperty({ type: ExtractedParticipantsDto })
  participants!: ExtractedParticipantsDto;

  @ApiProperty({ type: [ExtractWarningDto] })
  warnings!: ExtractWarningDto[];
}
