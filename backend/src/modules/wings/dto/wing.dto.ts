import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { toBoolean, trimText } from '../../../common/dto/transforms';
import { normalizeBangla } from '../../../common/utils/bangla';
import { IsEnglishName } from '../../../common/validators/english-name';

export class CreateWingDto {
  @ApiProperty({ example: 'কম্পিউটার উইং' })
  @Transform(trimText)
  @IsString({ message: 'বাংলা নাম দিন।' })
  @IsNotEmpty({ message: 'বাংলা নাম দিন।' })
  @MaxLength(200, { message: 'বাংলা নাম সর্বোচ্চ ২০০ অক্ষরের হতে পারে।' })
  nameBn!: string;

  @ApiProperty({
    example: 'Computer Wing',
    description: 'Unique (case-insensitive)',
  })
  @Transform(trimText)
  @IsString({ message: 'ইংরেজি নাম দিন।' })
  @IsNotEmpty({ message: 'ইংরেজি নাম দিন।' })
  @MaxLength(200, { message: 'ইংরেজি নাম সর্বোচ্চ ২০০ অক্ষরের হতে পারে।' })
  @IsEnglishName()
  nameEn!: string;

  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @IsBoolean({ message: 'isActive true অথবা false হতে হবে।' })
  isActive?: boolean;
}

export class UpdateWingDto extends PartialType(CreateWingDto) {}

/** Trim, collapse spaces, normalizeBangla each name; anything else is left for validation. */
function cleanAliases(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return (value as unknown[]).map((v) =>
    typeof v === 'string' ? normalizeBangla(v.trim().replace(/\s+/g, ' ')) : v,
  );
}

/** v1.24: PUT /wings/:id/aliases — replaces the extra names of a wing (ADMIN). */
export class WingAliasesDto {
  @ApiProperty({
    type: [String],
    example: ['আইসিটি উইং', 'ICT Wing'],
    maxItems: 20,
    description: 'Each 1–200 characters; an empty list removes all',
  })
  @IsArray({ message: 'অন্য নামের তালিকা দিন।' })
  @ArrayMaxSize(20, { message: 'সর্বোচ্চ ২০টি অন্য নাম দেওয়া যাবে।' })
  @Transform(({ value }: { value: unknown }) => cleanAliases(value))
  @IsString({ each: true, message: 'অন্য নাম লেখা হতে হবে।' })
  @IsNotEmpty({ each: true, message: 'অন্য নাম খালি রাখা যাবে না।' })
  @MaxLength(200, {
    each: true,
    message: 'অন্য নাম সর্বোচ্চ ২০০ অক্ষরের হতে পারে।',
  })
  aliases!: string[];
}

export class WingListQueryDto {
  @ApiPropertyOptional({
    example: true,
    description: 'true = only active wings',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean({ message: 'activeOnly true অথবা false হতে হবে।' })
  activeOnly?: boolean;
}

export class WingResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'কম্পিউটার উইং' })
  nameBn!: string;

  @ApiProperty({ example: 'Computer Wing' })
  nameEn!: string;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiProperty({
    example: 23,
    description: 'Users that currently belong to this wing',
  })
  userCount!: number;

  @ApiProperty({
    type: [String],
    example: ['আইসিটি উইং'],
    description: 'v1.24: extra names used by the notice matching ("অন্য নাম")',
  })
  aliases!: string[];

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}
