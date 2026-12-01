import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Repository } from 'typeorm';
import type { AuthUser } from '../../common/types/auth-user';
import type { EnvVars } from '../../config/env.validation';
import type { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/enums/audit-action.enum';
import type { AppSetting } from './entities/app-setting.entity';
import { SettingsService } from './settings.service';

/** v1.21 part 2: noticeExtractionMethod; v1.23 part 1: the storage settings. */

interface FindArgs {
  where: { key: string | { _value?: string[]; value?: string[] } };
}

function setup(key: string, stored: Record<string, string> = {}) {
  const rows = new Map<string, Partial<AppSetting>>(
    Object.entries(stored).map(([k, value]) => [k, { key: k, value }]),
  );
  const save = jest.fn((v: Partial<AppSetting>) => {
    rows.set(v.key!, v);
    return Promise.resolve(v);
  });
  const keysOf = (args: FindArgs): string[] => {
    const k = args.where.key;
    if (typeof k === 'string') return [k];
    return k._value ?? k.value ?? [];
  };
  const repo = {
    find: jest.fn((args: FindArgs) =>
      Promise.resolve(
        keysOf(args)
          .map((k) => rows.get(k))
          .filter(Boolean),
      ),
    ),
    findOne: jest.fn((args: FindArgs) =>
      Promise.resolve(rows.get(keysOf(args)[0]) ?? null),
    ),
    create: jest.fn((v: Partial<AppSetting>) => ({ ...v })),
    save,
  } as unknown as Repository<AppSetting>;
  const config = {
    get: () => key,
  } as unknown as ConfigService<EnvVars, true>;
  const log = jest.fn().mockResolvedValue(undefined);
  const audit = { log } as unknown as AuditService;
  return { service: new SettingsService(repo, config, audit), log, save };
}

const ADMIN = { id: 'admin-1' } as AuthUser;

describe('SettingsService', () => {
  it('defaults to OCR and the storage defaults when no row exists', async () => {
    const { service } = setup('');
    expect(await service.get()).toEqual({
      noticeExtractionMethod: 'OCR',
      aiAvailable: false,
      storageLimitGb: 100,
      storageWarningPercent: 80,
      storageCleanupEnabled: true,
    });
  });

  it('makes the AI option unavailable without a key (400, nothing saved)', async () => {
    const { service, save, log } = setup('   ');
    expect(service.aiAvailable()).toBe(false);
    await expect(
      service.update(ADMIN, { noticeExtractionMethod: 'AI' }, null),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(save).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('switches to AI with a key and audits the change', async () => {
    const { service, log } = setup('test-key-placeholder');
    const result = await service.update(
      ADMIN,
      { noticeExtractionMethod: 'AI' },
      '127.0.0.1',
    );
    expect(result.noticeExtractionMethod).toBe('AI');
    expect(result.aiAvailable).toBe(true);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.SETTING_CHANGED,
        before: { key: 'noticeExtractionMethod', value: 'OCR' },
        after: { key: 'noticeExtractionMethod', value: 'AI' },
      }),
    );
    // The key is never part of the audit entry.
    expect(JSON.stringify(log.mock.calls)).not.toContain(
      'test-key-placeholder',
    );
  });

  it('does not audit when nothing changes', async () => {
    const { service, log } = setup('k', { noticeExtractionMethod: 'OCR' });
    await service.update(ADMIN, { noticeExtractionMethod: 'OCR' }, null);
    expect(log).not.toHaveBeenCalled();
  });

  it('refuses an empty PATCH body (400)', async () => {
    const { service } = setup('k');
    await expect(service.update(ADMIN, {}, null)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('ignores an unknown stored value', async () => {
    const { service } = setup('k', { noticeExtractionMethod: 'SOMETHING' });
    expect(await service.noticeExtractionMethod()).toBe('OCR');
  });

  it('saves the storage settings and audits each changed key', async () => {
    const { service, log } = setup('k');
    const result = await service.update(
      ADMIN,
      {
        storageLimitGb: 250,
        storageWarningPercent: 80, // unchanged → no audit entry
        storageCleanupEnabled: false,
      },
      null,
    );
    expect(result).toMatchObject({
      storageLimitGb: 250,
      storageWarningPercent: 80,
      storageCleanupEnabled: false,
    });
    expect(log).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        before: { key: 'storageLimitGb', value: '100' },
        after: { key: 'storageLimitGb', value: '250' },
      }),
    );
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        before: { key: 'storageCleanupEnabled', value: 'true' },
        after: { key: 'storageCleanupEnabled', value: 'false' },
      }),
    );
  });

  it('falls back to the defaults for broken stored storage values', async () => {
    const { service } = setup('k', {
      storageLimitGb: '0',
      storageWarningPercent: 'abc',
      storageCleanupEnabled: 'yes',
    });
    expect(await service.storageSettings()).toEqual({
      limitGb: 100,
      warningPercent: 80,
      cleanupEnabled: true,
    });
  });
});
