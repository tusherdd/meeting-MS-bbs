import { NotFoundException } from '@nestjs/common';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_RELEASE_MESSAGES } from './app-release.messages';
import type { AppReleaseOptions } from './app-release.options';
import { APK_FILE_NAME, AppReleaseService } from './app-release.service';

/** A ZIP header + filler stands in for a real APK. */
const APK_BYTES = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.alloc(2048, 7),
]);

async function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

describe('AppReleaseService (v1.25 part 2)', () => {
  let dir: string;

  const service = (over: Partial<AppReleaseOptions> = {}) =>
    new AppReleaseService({
      versionCode: 3,
      versionName: '1.0.2',
      minVersionCode: 1,
      notes: 'নতুন সংস্করণ',
      downloadsDir: dir,
      appUrl: 'https://meeting.example.gov.bd/',
      ...over,
    });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bbs-app-release-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  describe('androidVersion()', () => {
    it('returns the env values, the fixed apkUrl and the file size', async () => {
      writeFileSync(join(dir, APK_FILE_NAME), APK_BYTES);
      await expect(service().androidVersion()).resolves.toEqual({
        versionCode: 3,
        versionName: '1.0.2',
        apkUrl: 'https://meeting.example.gov.bd/api/v1/app/android.apk',
        minSupportedVersionCode: 1,
        notes: 'নতুন সংস্করণ',
        apkSize: APK_BYTES.length,
      });
    });

    it('uses the version code as name when no name is set', async () => {
      writeFileSync(join(dir, APK_FILE_NAME), APK_BYTES);
      const res = await service({ versionName: undefined }).androidVersion();
      expect(res.versionName).toBe('3');
    });

    it('404 when ANDROID_APP_VERSION_CODE is unset (even with the file)', async () => {
      writeFileSync(join(dir, APK_FILE_NAME), APK_BYTES);
      await expect(
        service({ versionCode: undefined }).androidVersion(),
      ).rejects.toThrow(
        new NotFoundException(APP_RELEASE_MESSAGES.notPublished),
      );
    });

    it('404 when the APK file does not exist', async () => {
      await expect(service().androidVersion()).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('404 when the downloads folder does not exist', async () => {
      await expect(
        service({ downloadsDir: join(dir, 'missing') }).androidVersion(),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('404 for an empty file or a folder named bbs-meeting.apk', async () => {
      writeFileSync(join(dir, APK_FILE_NAME), '');
      await expect(service().androidVersion()).rejects.toBeInstanceOf(
        NotFoundException,
      );
      rmSync(join(dir, APK_FILE_NAME));
      mkdirSync(join(dir, APK_FILE_NAME));
      await expect(service().androidVersion()).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('openApk() and path safety', () => {
    it('streams exactly the bytes of bbs-meeting.apk with its size', async () => {
      writeFileSync(join(dir, APK_FILE_NAME), APK_BYTES);
      const { size, stream } = await service().openApk();
      expect(size).toBe(APK_BYTES.length);
      expect((await readAll(stream)).equals(APK_BYTES)).toBe(true);
    });

    it('always reads the fixed file name inside the configured folder', () => {
      expect(service().apkPath()).toBe(join(dir, APK_FILE_NAME));
    });

    it('never serves another file of the folder', async () => {
      writeFileSync(join(dir, 'other.apk'), APK_BYTES);
      writeFileSync(join(dir, '.env'), 'SECRET=1');
      await expect(service().openApk()).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('refuses a symbolic link named bbs-meeting.apk', async () => {
      const outside = join(dir, 'outside.txt');
      writeFileSync(outside, 'not an apk');
      try {
        symlinkSync(outside, join(dir, APK_FILE_NAME));
      } catch {
        return; // no symlink permission (e.g. Windows without developer mode)
      }
      await expect(service().openApk()).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(service().androidVersion()).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('404 when not published, even if the file exists', async () => {
      writeFileSync(join(dir, APK_FILE_NAME), APK_BYTES);
      await expect(
        service({ versionCode: undefined }).openApk(),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
