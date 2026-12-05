import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { MESSAGE_CATALOG } from '../src/common/i18n/message-catalog';
import {
  APP_RELEASE_OPTIONS,
  type AppReleaseOptions,
} from '../src/modules/app-release/app-release.options';
import { APK_FILE_NAME } from '../src/modules/app-release/app-release.service';

/**
 * v1.25 part 2 (SPEC.md §15): public Android app endpoints. The env is cached at import time,
 * so the release settings are replaced through APP_RELEASE_OPTIONS (a mutable object).
 */
describe('Android app release (e2e, v1.25)', () => {
  let app: INestApplication<App>;
  let dir: string;
  const APK = Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    Buffer.alloc(4096, 1),
  ]);
  const options: AppReleaseOptions = {
    versionCode: 7,
    versionName: '1.1.0',
    minVersionCode: 5,
    notes: 'নতুন সুবিধা',
    downloadsDir: '',
  };
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'bbs-app-e2e-'));
    options.downloadsDir = dir;
    // A secret next to the APK: must never be reachable.
    writeFileSync(join(dir, 'secret.txt'), 'do-not-serve');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APP_RELEASE_OPTIONS)
      .useValue(options)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    options.versionCode = 7;
    writeFileSync(join(dir, APK_FILE_NAME), APK);
  });

  describe('GET /api/v1/app/android-version', () => {
    it('200 without login, with the env values and the relative apkUrl', async () => {
      const res = await http().get('/api/v1/app/android-version').expect(200);
      expect(res.body).toEqual({
        versionCode: 7,
        versionName: '1.1.0',
        // Relative: the app resolves it against its own BASE_URL (hairpin-safe, v1.25 fix).
        apkUrl: '/api/v1/app/android.apk',
        minSupportedVersionCode: 5,
        notes: 'নতুন সুবিধা',
        apkSize: APK.length,
      });
    });

    it('404 when ANDROID_APP_VERSION_CODE is unset', async () => {
      options.versionCode = undefined;
      const res = await http()
        .get('/api/v1/app/android-version')
        .set('Accept-Language', 'bn')
        .expect(404);
      expect((res.body as { message: string }).message).toBe(
        MESSAGE_CATALOG.APP_NOT_PUBLISHED.bn,
      );
    });

    it('404 (English) when the APK file is missing', async () => {
      rmSync(join(dir, APK_FILE_NAME));
      const res = await http()
        .get('/api/v1/app/android-version')
        .set('Accept-Language', 'en')
        .expect(404);
      expect((res.body as { message: string }).message).toBe(
        MESSAGE_CATALOG.APP_NOT_PUBLISHED.en,
      );
    });
  });

  describe('GET /api/v1/app/android.apk', () => {
    it('streams the APK without login, with the download headers', async () => {
      const res = await http()
        .get('/api/v1/app/android.apk')
        .buffer(true)
        .parse((response, done) => {
          const chunks: Buffer[] = [];
          response.on('data', (c: Buffer) => chunks.push(c));
          response.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(res.headers['content-type']).toBe(
        'application/vnd.android.package-archive',
      );
      expect(res.headers['content-disposition']).toBe(
        'attachment; filename="bbs-meeting.apk"',
      );
      expect(res.headers['content-length']).toBe(String(APK.length));
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.compare(res.body as Buffer, APK)).toBe(0);
    });

    it('404 when the file is missing', async () => {
      rmSync(join(dir, APK_FILE_NAME));
      await http().get('/api/v1/app/android.apk').expect(404);
    });

    it('404 when not published, even with the file present', async () => {
      options.versionCode = undefined;
      await http().get('/api/v1/app/android.apk').expect(404);
    });
  });

  describe('path safety: no user-controlled path reaches the file system', () => {
    it.each([
      '/api/v1/app/secret.txt',
      '/api/v1/app/..%2fsecret.txt',
      '/api/v1/app/%2e%2e%2f%2e%2e%2fpackage.json',
      '/api/v1/app/android.apk%2f..%2fsecret.txt',
      '/api/v1/app/android.apk/../secret.txt',
      '/api/v1/app/..%5c..%5c.env',
    ])('%s → 404 and never the secret', async (path) => {
      const res = await http().get(path);
      expect(res.status).toBe(404);
      expect(res.text).not.toContain('do-not-serve');
    });

    it('query parameters cannot choose another file', async () => {
      const res = await http()
        .get('/api/v1/app/android.apk?file=secret.txt&path=../secret.txt')
        .buffer(true)
        .parse((response, done) => {
          const chunks: Buffer[] = [];
          response.on('data', (c: Buffer) => chunks.push(c));
          response.on('end', () => done(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      expect(Buffer.compare(res.body as Buffer, APK)).toBe(0);
    });
  });
});
