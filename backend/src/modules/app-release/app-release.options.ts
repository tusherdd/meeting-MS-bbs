import { ConfigService } from '@nestjs/config';
import type { EnvVars } from '../../config/env.validation';

/** Injection token of the Android release settings (tests replace it with their own values). */
export const APP_RELEASE_OPTIONS = Symbol('APP_RELEASE_OPTIONS');

export interface AppReleaseOptions {
  /** Unset = the app is not published (both endpoints answer 404). */
  versionCode?: number;
  versionName?: string;
  minVersionCode: number;
  notes: string;
  /** Folder holding the one APK file. */
  downloadsDir: string;
  /** Public base URL of the API, e.g. https://meeting.bbs.gov.bd (no trailing slash needed). */
  appUrl: string;
}

export function appReleaseOptionsFrom(
  config: ConfigService<EnvVars, true>,
): AppReleaseOptions {
  return {
    versionCode: config.get('ANDROID_APP_VERSION_CODE', { infer: true }),
    versionName: config.get('ANDROID_APP_VERSION_NAME', { infer: true }),
    minVersionCode: config.get('ANDROID_APP_MIN_VERSION_CODE', { infer: true }),
    notes: config.get('ANDROID_APP_NOTES', { infer: true }),
    downloadsDir: config.get('APP_DOWNLOADS_DIR', { infer: true }),
    appUrl: config.get('APP_URL', { infer: true }),
  };
}
