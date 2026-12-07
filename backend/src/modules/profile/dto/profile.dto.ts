import { ApiProperty, OmitType, PartialType, PickType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import { normalizeEmail } from '../../../common/dto/transforms';
import { CreateUserDto } from '../../users/dto/create-user.dto';
import { UserDetailDto } from '../../users/dto/user-response.dto';

/**
 * The ONLY fields an officer may change on their own profile (SPEC.md §6.2). Anything else —
 * loginEmail, designationId, role, isActive, ... — is rejected by the global ValidationPipe
 * (forbidNonWhitelisted). Login email: POST /profile/login-email (v1.26); designation: change request.
 * v1.16: additional charges are admin only (their designation grants office report scope).
 */
export class UpdateProfileDto extends PartialType(
  PickType(CreateUserDto, [
    'nameBn',
    'nameEn',
    'mobile',
    'mobileAlt',
    'officePhone',
    'fax',
    'wingId',
    'designationRemark',
  ] as const),
) {}

/** My own profile: the admin detail view without admin-only fields. */
export class ProfileResponseDto extends OmitType(UserDetailDto, [
  'failedLoginCount',
  'isActive',
] as const) {}

export class ChangeNotificationEmailDto {
  @ApiProperty({
    example: 'rahim.personal@gmail.com',
    description:
      'New address; becomes active only after the link sent to it is clicked',
  })
  @Transform(normalizeEmail)
  @IsEmail({}, { message: 'সঠিক Email ঠিকানা দিন।' })
  @MaxLength(254, { message: 'Email খুব দীর্ঘ।' })
  email!: string;
}

/** v1.26 part C: self-service login email change. */
export class ChangeLoginEmailDto {
  @ApiProperty({
    example: 'rahim.new@bbs.gov.bd',
    description:
      'New login email (case-insensitive, stored in lowercase). Must not be used by any account. ' +
      'Becomes the login email only after the link sent to it is clicked.',
  })
  @Transform(normalizeEmail)
  @IsEmail({}, { message: 'সঠিক Login Email দিন।' })
  @MaxLength(254, { message: 'Email খুব দীর্ঘ।' })
  newEmail!: string;

  @ApiProperty({ example: 'OldSecret123', format: 'password' })
  @IsString({ message: 'বর্তমান Password দিন।' })
  @IsNotEmpty({ message: 'বর্তমান Password দিন।' })
  @MaxLength(128, { message: 'Password সর্বোচ্চ ১২৮ অক্ষরের হতে পারে।' })
  currentPassword!: string;
}

export class VerifyNotificationEmailQueryDto {
  @ApiProperty({ description: 'Token from the verification link (?token=...)' })
  @IsString({ message: 'যাচাই টোকেন দিন।' })
  @Length(20, 200, { message: 'যাচাই Link-টি অবৈধ।' })
  token!: string;
}

/** Swagger body for multipart photo upload. */
export class PhotoUploadDto {
  @ApiProperty({
    type: 'string',
    format: 'binary',
    description:
      'JPEG, PNG or WebP. Re-encoded to a 512×512 WebP; EXIF/GPS removed.',
  })
  file!: unknown;
}
