import { ConfigService } from '@nestjs/config';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EnvVars } from '../../config/env.validation';
import { AvatarStorageService } from './avatar-storage.service';

describe('AvatarStorageService (v1.22.1: Windows-safe stored path)', () => {
  let dir: string;
  let storage: AvatarStorageService;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'avatar-storage-'));
    const config = {
      get: () => dir,
    } as unknown as ConfigService<EnvVars, true>;
    storage = new AvatarStorageService(config);
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('stores "avatars/<uuid>.webp" with a forward slash on every OS (DB value and URL part)', async () => {
    const rel = await storage.save(Buffer.from('webp'));
    expect(rel).toMatch(/^avatars\/[0-9a-f-]{36}\.webp$/);
    expect(rel).not.toContain('\\');
    expect(existsSync(join(dir, 'avatars', rel.split('/')[1]))).toBe(true);
  });

  it('removes a stored file by that relative path', async () => {
    const rel = await storage.save(Buffer.from('webp'));
    await storage.remove(rel);
    expect(existsSync(join(dir, 'avatars', rel.split('/')[1]))).toBe(false);
  });
});
