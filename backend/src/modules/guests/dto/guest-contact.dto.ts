import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  normalizeEmail,
  normalizePhone,
  trimText,
  trimToNull,
} from '../../../common/dto/transforms';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { normalizeBangla } from '../../../common/utils/bangla';
import type { TransformFnParams } from 'class-transformer';

/** trimToNull + normalizeBangla (optional guest text). */
const optionalBangla = (params: TransformFnParams): unknown => {
  const v = trimToNull(params);
  return typeof v === 'string' ? normalizeBangla(v) : v;
};
const requiredBangla = (params: TransformFnParams): unknown => {
  const v = trimText(params);
  return typeof v === 'string' ? normalizeBangla(v) : v;
};
/** '' → null, else trimmed and lower-cased. */
const optionalEmail = (params: TransformFnParams): unknown => {
  const v = normalizeEmail(params);
  return v === '' ? null : v;
};

export const GUEST_SUGGEST_FIELDS = [
  'name',
  'designation',
  'organization',
] as const;

/** GET /guest-contacts/suggest (autocomplete in the meeting form). */
export class GuestSuggestQueryDto {
  @ApiProperty({ example: 'পরিকল্পনা', description: 'At least 2 characters' })
  @Transform(requiredBangla)
  @IsString({ message: 'খোঁজার লেখা দিন।' })
  @Length(2, 100, { message: 'খোঁজার লেখা ২ থেকে ১০০ অক্ষরের হতে হবে।' })
  q!: string;

  @ApiPropertyOptional({
    enum: GUEST_SUGGEST_FIELDS,
    default: 'name',
    description: 'The field being typed (name, designation or organization)',
  })
  @IsOptional()
  @IsIn(GUEST_SUGGEST_FIELDS, { message: 'field সঠিক নয়।' })
  field?: (typeof GUEST_SUGGEST_FIELDS)[number];
}

/**
 * One autocomplete entry. For officers (non-admins) ONLY id, name, designation and organization:
 * email and phone are never sent (SPEC.md §6.15). Admins also get them.
 */
export class GuestSuggestionDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'পরিকল্পনা মন্ত্রণালয়ের একজন প্রতিনিধি' })
  name!: string;
  @ApiProperty({ type: String, nullable: true }) designation!: string | null;
  @ApiProperty({ type: String, nullable: true }) organization!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Admins only',
  })
  email?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Admins only',
  })
  phone?: string | null;
}

/** GET /guest-contacts (admin list). */
export class GuestContactQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Name, designation, organization, email or phone',
  })
  @IsOptional()
  @Transform(optionalBangla)
  @IsString({ message: 'খোঁজার লেখা দিন।' })
  @MaxLength(100, { message: 'খোঁজার লেখা সর্বোচ্চ ১০০ অক্ষরের হতে পারে।' })
  search?: string | null;
}

export class GuestContactDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) designation!: string | null;
  @ApiProperty({ type: String, nullable: true }) organization!: string | null;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
  @ApiProperty({ example: 3, description: 'Times added to a meeting' })
  useCount!: number;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastUsedAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
}

/** PATCH /guest-contacts/:id (ADMIN). Optional fields: null or '' clears. */
export class UpdateGuestContactDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @Transform(requiredBangla)
  @IsString({ message: 'অতিথি কর্মকর্তার নাম দিন।' })
  @Length(1, 200, {
    message: 'অতিথি কর্মকর্তার নাম ১ থেকে ২০০ অক্ষরের হতে হবে।',
  })
  name?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 })
  @IsOptional()
  @Transform(optionalBangla)
  @ValidateIf((_o, v) => v !== null)
  @IsString({ message: 'অতিথি কর্মকর্তার পদবি দিন।' })
  @MaxLength(200, {
    message: 'অতিথি কর্মকর্তার পদবি সর্বোচ্চ ২০০ অক্ষরের হতে পারে।',
  })
  designation?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 })
  @IsOptional()
  @Transform(optionalBangla)
  @ValidateIf((_o, v) => v !== null)
  @IsString({ message: 'অতিথি কর্মকর্তার প্রতিষ্ঠান দিন।' })
  @MaxLength(200, {
    message: 'অতিথি কর্মকর্তার প্রতিষ্ঠান সর্বোচ্চ ২০০ অক্ষরের হতে পারে।',
  })
  organization?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 254 })
  @IsOptional()
  @Transform(optionalEmail)
  @ValidateIf((_o, v) => v !== null)
  @IsString({ message: 'অতিথি কর্মকর্তার Email দিন।' })
  @MaxLength(254, { message: 'অতিথি কর্মকর্তার Email খুব দীর্ঘ।' })
  @IsEmail({}, { message: 'অতিথি কর্মকর্তার সঠিক Email ঠিকানা দিন।' })
  email?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 30 })
  @IsOptional()
  @Transform(normalizePhone)
  @ValidateIf((_o, v) => v !== null)
  @IsString({ message: 'ফোন নম্বর সঠিক নয়।' })
  @MaxLength(30, { message: 'ফোন নম্বর সর্বোচ্চ ৩০ অক্ষরের হতে পারে।' })
  phone?: string | null;
}

/** POST /guest-contacts/merge (ADMIN): the meetings of `removeId` move to `keepId`. */
export class MergeGuestContactsDto {
  @ApiProperty({ format: 'uuid', description: 'The entry that stays' })
  @Type(() => String)
  @IsUUID('all', { message: 'অবৈধ আইডি।' })
  keepId!: string;

  @ApiProperty({
    format: 'uuid',
    description: 'The entry merged into keepId and deleted',
  })
  @Type(() => String)
  @IsUUID('all', { message: 'অবৈধ আইডি।' })
  removeId!: string;
}
