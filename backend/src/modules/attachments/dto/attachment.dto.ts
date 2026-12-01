import { ApiProperty } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { normalizeBangla } from '../../../common/utils/bangla';
import { MAX_ATTACHMENT_NAME, MAX_ATTACHMENTS } from '../attachment-rules';
import { ATTACHMENT_MESSAGES as MSG } from '../attachments.messages';

/** Trim, collapse inner whitespace, store the Bangla nukta letters in one form (§13.13). */
const cleanLabel = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string'
    ? normalizeBangla(value.trim().replace(/\s+/g, ' '))
    : value;

/** One "অন্যান্য সংযুক্তি" file (v1.17, SPEC.md §6.11). */
export class AttachmentDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    example: 'বাজেট প্রস্তাব',
    description: 'The label typed by the organizer ("ফাইলের নাম")',
  })
  name!: string;

  @ApiProperty({
    example: 'budget-2026.pdf',
    description:
      'Sanitized original file name; the extension follows the detected type',
  })
  originalName!: string;

  @ApiProperty({
    example: 'application/pdf',
    description:
      'Detected from the bytes: application/pdf, image/jpeg or image/png (the DOCX type only for files stored before v1.22)',
  })
  mime!: string;

  @ApiProperty({ example: 182044, description: 'Size in bytes' })
  size!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  uploadedAt!: Date;

  @ApiProperty({
    example: false,
    description:
      'v1.23: true when the storage cleanup removed the file to free space (the row stays; no view / download, the download answers 410 Gone).',
  })
  removed!: boolean;
}

export class AttachmentListDto {
  @ApiProperty({
    type: AttachmentDto,
    isArray: true,
    description: 'Oldest first',
  })
  items!: AttachmentDto[];

  @ApiProperty({
    example: true,
    description:
      'I may add and remove attachments (the organizer; not for cancelled meetings)',
  })
  canManage!: boolean;

  @ApiProperty({
    example: MAX_ATTACHMENTS,
    description: 'At most this many per meeting',
  })
  max!: number;
}

/**
 * Validated text fields of POST /meetings/:id/attachments (`@Body()`).
 * The file part is NOT a property here: with target ES2023 TypeScript defines every declared class
 * field on the instance (`file = undefined`), and `forbidNonWhitelisted` would then reject "file"
 * for every upload in the tsc build. multer takes the file before validation anyway.
 */
export class AttachmentUploadFieldsDto {
  @ApiProperty({
    example: 'বাজেট প্রস্তাব',
    maxLength: MAX_ATTACHMENT_NAME,
    description:
      'The label shown for the file ("ফাইলের নাম"), required, max 150 characters',
  })
  @Transform(cleanLabel)
  @IsString({ message: MSG.nameRequired })
  @IsNotEmpty({ message: MSG.nameRequired })
  @MaxLength(MAX_ATTACHMENT_NAME, { message: MSG.nameTooLong })
  name!: string;
}

/** Swagger-only multipart body (`@ApiBody`): the fields plus the `file` part. Never used for validation. */
export class AttachmentUploadDto extends AttachmentUploadFieldsDto {
  @ApiProperty({
    type: 'string',
    format: 'binary',
    description: 'One PDF, JPEG or PNG file, max 5 MB (v1.22: no DOCX)',
  })
  file?: unknown;
}
