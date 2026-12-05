import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { constants, type ReadStream } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { API_PREFIX } from '../../app.setup';
import { APP_RELEASE_MESSAGES } from './app-release.messages';
import {
  APP_RELEASE_OPTIONS,
  type AppReleaseOptions,
} from './app-release.options';
import type { AndroidVersionResponseDto } from './dto/android-version-response.dto';

/** The one APK file name: fixed, never taken from a request (SPEC.md §15). */
export const APK_FILE_NAME = 'bbs-meeting.apk';
export const APK_MIME = 'application/vnd.android.package-archive';
/** Path of the download route below the API prefix. */
export const APK_ROUTE = 'app/android.apk';
/**
 * apkUrl of the version answer: a RELATIVE path (v1.25 fix). The app resolves it against the
 * address it is using right now, so a phone in the office LAN downloads from the LAN address
 * (no hairpin NAT through the public IP) and the website's /app page stays same-origin.
 */
export const APK_URL_PATH = `/${API_PREFIX}/${APK_ROUTE}`;

/** O_NOFOLLOW where the OS has it (not on Windows): never read through a symbolic link. */
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

@Injectable()
export class AppReleaseService {
  constructor(
    @Inject(APP_RELEASE_OPTIONS) private readonly options: AppReleaseOptions,
  ) {}

  /** Absolute path of the published APK: the configured folder + the fixed name. */
  apkPath(): string {
    return resolve(this.options.downloadsDir, APK_FILE_NAME);
  }

  /** GET /app/android-version: 404 when no version is set or the APK file is missing. */
  async androidVersion(): Promise<AndroidVersionResponseDto> {
    const versionCode = this.requireVersionCode();
    const size = await this.apkSize();
    if (size === null) throw this.notPublished();
    return {
      versionCode,
      versionName: this.options.versionName ?? String(versionCode),
      apkUrl: APK_URL_PATH,
      minSupportedVersionCode: this.options.minVersionCode,
      notes: this.options.notes,
      apkSize: size,
    };
  }

  /** GET /app/android.apk: the file as a stream with its size; 404 like androidVersion(). */
  async openApk(): Promise<{ size: number; stream: ReadStream }> {
    this.requireVersionCode();
    if ((await this.apkSize()) === null) throw this.notPublished();
    let handle;
    try {
      handle = await open(this.apkPath(), OPEN_FLAGS);
    } catch {
      throw this.notPublished();
    }
    // Size from the opened file itself (the file could be replaced between the checks).
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size === 0) {
      await handle.close();
      throw this.notPublished();
    }
    return { size: stat.size, stream: handle.createReadStream() };
  }

  private requireVersionCode(): number {
    const code = this.options.versionCode;
    if (code === undefined || code === null) throw this.notPublished();
    return code;
  }

  /** Size of a regular, non-empty APK file; null when missing, a folder or a symbolic link. */
  private async apkSize(): Promise<number | null> {
    try {
      const stat = await lstat(this.apkPath());
      return stat.isFile() && stat.size > 0 ? stat.size : null;
    } catch {
      return null;
    }
  }

  private notPublished(): NotFoundException {
    return new NotFoundException(APP_RELEASE_MESSAGES.notPublished);
  }
}
