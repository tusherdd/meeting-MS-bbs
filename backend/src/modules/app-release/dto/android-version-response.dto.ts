import { ApiProperty } from '@nestjs/swagger';

/** Body of GET /app/android-version (read by mobile/lib/update/version_check.dart and the /app page). */
export class AndroidVersionResponseDto {
  @ApiProperty({
    example: 2,
    description: 'versionCode of the published APK (grows with every release)',
  })
  versionCode!: number;

  @ApiProperty({ example: '1.0.1', description: 'versionName shown to users' })
  versionName!: string;

  @ApiProperty({
    example: '/api/v1/app/android.apk',
    description:
      'Relative path of the APK; clients resolve it against the address they use (no hairpin NAT)',
  })
  apkUrl!: string;

  @ApiProperty({
    example: 1,
    description:
      'Installed builds below this number must update (0 = no forced update)',
  })
  minSupportedVersionCode!: number;

  @ApiProperty({
    example: 'নতুন: নোটিশ থেকে পূরণ আরও দ্রুত।',
    description: 'Short release notes (may be empty)',
  })
  notes!: string;

  @ApiProperty({
    example: 18_874_368,
    description: 'Size of the APK file in bytes (for the download page)',
  })
  apkSize!: number;
}
