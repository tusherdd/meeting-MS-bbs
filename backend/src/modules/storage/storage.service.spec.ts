import type { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import type { EnvVars } from '../../config/env.validation';
import type { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/enums/audit-action.enum';
import type { DecisionStorageService } from '../decisions/decision-storage.service';
import { NotificationType } from '../notifications/enums/notification-type.enum';
import type { NotificationsService } from '../notifications/notifications.service';
import type {
  SettingsService,
  StorageSettings,
} from '../settings/settings.service';
import { BYTES_PER_GB, type CleanupCandidate } from './storage-rules';
import { StorageService } from './storage.service';

/** v1.23 part 1 (SPEC.md §6.14): the nightly cleanup and the once-per-day warning. */

const GB = BYTES_PER_GB;

function candidate(
  id: string,
  size: number,
  uploadedAt = '2026-01-01T00:00:00Z',
): CleanupCandidate {
  return {
    id,
    kind: 'ATTACHMENT',
    meetingId: '11111111-2222-4333-8444-555555555555',
    meetingStatus: 'COMPLETED',
    storedName: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.pdf',
    size,
    uploadedAt: new Date(uploadedAt),
  };
}

function setup(opts: {
  settings?: Partial<StorageSettings>;
  usedBytes: number;
  candidates?: CleanupCandidate[];
  disk?: 'removed' | 'missing' | 'unsafe' | 'failed';
}) {
  const markers = new Map<string, string>();
  const settings = {
    storageSettings: jest.fn().mockResolvedValue({
      limitGb: 1,
      warningPercent: 80,
      cleanupEnabled: true,
      ...opts.settings,
    }),
    marker: jest.fn((k: string) => Promise.resolve(markers.get(k) ?? null)),
    setMarker: jest.fn((k: string, v: string) => {
      markers.set(k, v);
      return Promise.resolve();
    }),
  } as unknown as SettingsService;
  const removeChecked = jest.fn().mockResolvedValue(opts.disk ?? 'removed');
  const files = { removeChecked } as unknown as DecisionStorageService;
  const log = jest
    .fn<Promise<void>, [Record<string, unknown>]>()
    .mockResolvedValue(undefined);
  const audit = { log } as unknown as AuditService;
  const notify = jest
    .fn<Promise<void>, [string[], { type: string; link?: string }]>()
    .mockResolvedValue(undefined);
  const notifications = { notify } as unknown as NotificationsService;
  const dataSource = {
    getRepository: () => ({
      find: jest.fn().mockResolvedValue([{ id: 'admin-1' }]),
    }),
  } as unknown as DataSource;
  const config = {
    get: () => true,
  } as unknown as ConfigService<EnvVars, true>;
  const service = new StorageService(
    dataSource,
    settings,
    files,
    audit,
    notifications,
    config,
  );
  let used = opts.usedBytes;
  jest
    .spyOn(service, 'usedSpace')
    .mockImplementation(() => Promise.resolve({ bytes: used, count: 3 }));
  const candidates = jest
    .spyOn(service, 'candidates')
    .mockResolvedValue(opts.candidates ?? []);
  const markDeleted = jest
    .spyOn(service, 'markDeleted')
    .mockImplementation((file) => {
      used -= file.size;
      return Promise.resolve(true);
    });
  return {
    service,
    removeChecked,
    log,
    notify,
    candidates,
    markDeleted,
    setUsed: (b: number) => (used = b),
  };
}

describe('StorageService.cleanup', () => {
  it('does nothing when the automatic cleanup is OFF', async () => {
    const t = setup({
      settings: { cleanupEnabled: false },
      usedBytes: 2 * GB,
      candidates: [candidate('a', GB)],
    });
    const result = await t.service.cleanup();
    expect(result.removed).toBe(0);
    expect(t.candidates).not.toHaveBeenCalled();
    expect(t.removeChecked).not.toHaveBeenCalled();
    expect(t.markDeleted).not.toHaveBeenCalled();
    expect(t.log).not.toHaveBeenCalled();
  });

  it('does nothing within the limit', async () => {
    const t = setup({ usedBytes: GB, candidates: [candidate('a', 10)] });
    expect((await t.service.cleanup()).removed).toBe(0);
    expect(t.removeChecked).not.toHaveBeenCalled();
  });

  it('removes the oldest files until within the limit and audits each one plus a summary', async () => {
    const t = setup({
      usedBytes: GB + 300,
      candidates: [
        candidate('new', 500, '2026-03-01T00:00:00Z'),
        candidate('old', 200, '2026-01-01T00:00:00Z'),
        candidate('mid', 200, '2026-02-01T00:00:00Z'),
      ],
    });
    const result = await t.service.cleanup();
    expect(t.markDeleted.mock.calls.map(([f]) => f.id)).toEqual(['old', 'mid']);
    expect(result).toMatchObject({
      removed: 2,
      bytesFreed: 400,
      stillOverLimit: false,
    });
    const actions = t.log.mock.calls.map(
      ([entry]) => (entry as { action: AuditAction }).action,
    );
    expect(actions).toEqual([
      AuditAction.STORAGE_FILE_REMOVED,
      AuditAction.STORAGE_FILE_REMOVED,
      AuditAction.STORAGE_CLEANUP_RUN,
    ]);
    expect(t.log.mock.calls[0][0]).toMatchObject({
      entityId: '11111111-2222-4333-8444-555555555555',
      before: { kind: 'ATTACHMENT', size: 200 },
    });
    expect(t.log.mock.calls[2][0]).toMatchObject({
      after: { count: 2, bytesFreed: 400 },
    });
    expect(t.notify).not.toHaveBeenCalled();
  });

  it('treats a file missing on disk as removed (row still marked)', async () => {
    const t = setup({
      usedBytes: GB + 10,
      candidates: [candidate('a', 50)],
      disk: 'missing',
    });
    const result = await t.service.cleanup();
    expect(result.removed).toBe(1);
    expect(t.markDeleted).toHaveBeenCalledTimes(1);
    expect(t.log.mock.calls[0][0]).toMatchObject({
      before: { missingOnDisk: true },
    });
  });

  it('skips a file whose path is unsafe (row untouched)', async () => {
    const t = setup({
      usedBytes: GB + 10,
      candidates: [candidate('a', 50)],
      disk: 'unsafe',
    });
    const result = await t.service.cleanup();
    expect(result.removed).toBe(0);
    expect(t.markDeleted).not.toHaveBeenCalled();
  });

  it('notifies the admins (once per day) when only files of scheduled meetings are left', async () => {
    const t = setup({ usedBytes: 2 * GB, candidates: [candidate('a', 10)] });
    const now = new Date('2026-12-01T20:00:00Z');
    const result = await t.service.cleanup(now);
    expect(result.stillOverLimit).toBe(true);
    expect(t.notify).toHaveBeenCalledTimes(1);
    expect(t.notify.mock.calls[0][1]).toMatchObject({
      type: NotificationType.STORAGE_OVER_LIMIT,
    });
    await t.service.cleanup(now);
    expect(t.notify).toHaveBeenCalledTimes(1);
  });
});

describe('StorageService.checkWarning', () => {
  it('warns the admins at the threshold, at most once per Dhaka day', async () => {
    const t = setup({ usedBytes: Math.ceil(0.85 * GB) });
    const morning = new Date('2026-12-01T03:00:00Z'); // 09:00 Dhaka
    const evening = new Date('2026-12-01T15:00:00Z'); // 21:00 Dhaka, same day
    const nextDay = new Date('2026-12-01T19:00:00Z'); // 01:00 Dhaka, next day

    expect(await t.service.checkWarning(morning)).toBe(true);
    expect(await t.service.checkWarning(evening)).toBe(false);
    expect(await t.service.checkWarning(nextDay)).toBe(true);
    expect(t.notify).toHaveBeenCalledTimes(2);
    expect(t.notify.mock.calls[0][0]).toEqual(['admin-1']);
    expect(t.notify.mock.calls[0][1]).toMatchObject({
      type: NotificationType.STORAGE_WARNING,
      link: '/admin/settings',
    });
  });

  it('does not warn below the threshold', async () => {
    const t = setup({ usedBytes: Math.floor(0.5 * GB) });
    expect(await t.service.checkWarning()).toBe(false);
    expect(t.notify).not.toHaveBeenCalled();
  });
});

describe('StorageService.preview', () => {
  it('reports what the next run would remove without deleting anything', async () => {
    const t = setup({
      usedBytes: GB + 100,
      candidates: [candidate('a', 60), candidate('b', 60), candidate('c', 60)],
    });
    expect(await t.service.preview()).toMatchObject({
      cleanupEnabled: true,
      fileCount: 2,
      bytes: 120,
      stillOverLimit: false,
    });
    expect(t.removeChecked).not.toHaveBeenCalled();
    expect(t.markDeleted).not.toHaveBeenCalled();
  });
});
