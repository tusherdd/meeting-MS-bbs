/**
 * v1.23 REAL storage cleanup (SPEC.md §6.14) on a separate, fresh database and temporary upload
 * folders (started by run.mjs: `npm run test:e2e:cleanup`). Unlike test/storage.e2e-spec.ts this
 * file runs the nightly job itself, which removes real files from disk.
 *
 * Seed (sizes in the rows in MiB, upload dates; real files on disk uploaded through the API):
 *   #1 COMPLETED  notice     300  2026-01-01  → removed (oldest)
 *   #2 SCHEDULED  attachment 300  2026-01-02  → kept (never a scheduled meeting's file)
 *   #3 CANCELLED  attachment 100  2026-01-03  → removed
 *   #4 COMPLETED  minutes    200  2026-01-04  → removed (used 900 <= 1024: stop)
 *   #5 CANCELLED  notice     200  2026-01-05  → kept
 *   #6 SCHEDULED  notice     300  2026-01-06  → kept
 *   #7 COMPLETED  attachment 100  2026-01-07  → kept
 * Used 1500 MiB, limit 1 GB (1024 MiB), warning 80 %.
 */
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { DateTime } from 'luxon';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { hashPassword } from '../../src/common/utils/password';
import { MeetingAttachment } from '../../src/modules/attachments/entities/meeting-attachment.entity';
import { AuditLog } from '../../src/modules/audit/entities/audit-log.entity';
import { AuditAction } from '../../src/modules/audit/enums/audit-action.enum';
import { MeetingDecisionFile } from '../../src/modules/decisions/entities/meeting-decision-file.entity';
import { Designation } from '../../src/modules/designations/entities/designation.entity';
import { Meeting } from '../../src/modules/meetings/entities/meeting.entity';
import { MeetingStatus } from '../../src/modules/meetings/enums/meeting-status.enum';
import { MeetingNoticeFile } from '../../src/modules/notices/entities/meeting-notice-file.entity';
import { Notification } from '../../src/modules/notifications/entities/notification.entity';
import { NotificationType } from '../../src/modules/notifications/enums/notification-type.enum';
import { StorageService } from '../../src/modules/storage/storage.service';
import { User } from '../../src/modules/users/entities/user.entity';
import { UserRole } from '../../src/modules/users/enums/user-role.enum';
import { CHECK_DB } from './cleanup-env';

const API = '/api/v1';
const PASSWORD = 'E2ePass1234';
const ZONE = 'Asia/Dhaka';
const DOMAIN = 'e2e-storage-check.test';
const MiB = 1024 ** 2;
const GiB = 1024 ** 3;

function pdf(label: string): Buffer {
  return Buffer.from(
    `%PDF-1.4\n% ${label}\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`,
    'latin1',
  );
}

function slot(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return DateTime.now()
    .setZone(ZONE)
    .startOf('day')
    .plus({ days: 30 })
    .set({ hour: h, minute: m })
    .toISO({ suppressMilliseconds: true })!;
}

type Kind = 'NOTICE' | 'ATTACHMENT' | 'MINUTES';
interface Seeded {
  no: number;
  kind: Kind;
  meetingId: string;
  id: string;
  storedName: string;
  sizeMiB: number;
  /** Bytes really written to disk (the row's size is replaced by sizeMiB). */
  realSize: number;
  uploadedAt: string;
}

describe('v1.23: the real storage cleanup on a separate database (e2e)', () => {
  let app: INestApplication<App>;
  let ds: DataSource;
  let storage: StorageService;
  let config: ConfigService;
  let decisionRoot: string;
  const ids = {} as Record<'org' | 'admin' | 'super' | 'retired', string>;
  const tokens = {} as Record<'org' | 'admin', string>;
  const meetings = {} as Record<
    'completed' | 'cancelled' | 'scheduled',
    string
  >;
  const files: Seeded[] = [];

  const http = () => request(app.getHttpServer());
  const as = (who: 'org' | 'admin') => ({
    Authorization: `Bearer ${tokens[who]}`,
  });
  const file = (no: number) => files.find((f) => f.no === no)!;
  const diskPath = (f: Seeded) =>
    f.kind === 'MINUTES'
      ? join(decisionRoot, f.meetingId, f.storedName)
      : join(
          decisionRoot,
          f.kind === 'NOTICE' ? 'notices' : 'attachments',
          f.meetingId,
          f.storedName,
        );
  const repoOf = (kind: Kind) =>
    kind === 'NOTICE'
      ? ds.getRepository(MeetingNoticeFile)
      : kind === 'ATTACHMENT'
        ? ds.getRepository(MeetingAttachment)
        : ds.getRepository(MeetingDecisionFile);
  const row = (f: Seeded) =>
    repoOf(f.kind).findOneByOrFail({ id: f.id }) as Promise<{
      deletedAt: Date | null;
      deletedReason: string | null;
    }>;
  const download = (f: Seeded) =>
    http()
      .get(
        f.kind === 'NOTICE'
          ? `${API}/meetings/${f.meetingId}/notice`
          : f.kind === 'ATTACHMENT'
            ? `${API}/meetings/${f.meetingId}/attachments/${f.id}`
            : `${API}/meetings/${f.meetingId}/decision/files/${f.id}`,
      )
      .set(as('org'));
  const audits = (action: AuditAction) =>
    ds
      .getRepository(AuditLog)
      .find({ where: { action }, order: { createdAt: 'ASC' } });
  const bells = (type: NotificationType) =>
    ds.getRepository(Notification).find({ where: { type } });

  /** The nightly job exactly as the scheduler starts it (SCHEDULER_ENABLED only for this call). */
  async function nightly(): Promise<void> {
    const original = config.get.bind(config) as (...args: unknown[]) => unknown;
    const withScheduler = (...args: unknown[]): unknown =>
      args[0] === 'SCHEDULER_ENABLED' ? true : original(...args);
    const spy = jest.spyOn(config, 'get').mockImplementation(withScheduler);
    try {
      await storage.nightly();
    } finally {
      spy.mockRestore();
    }
  }

  async function preview() {
    const res = await http()
      .get(`${API}/admin/settings/storage/preview`)
      .set(as('admin'))
      .expect(200);
    return res.body as {
      cleanupEnabled: boolean;
      usedBytes: number;
      limitBytes: number;
      fileCount: number;
      bytes: number;
      usedAfterBytes: number;
      stillOverLimit: boolean;
    };
  }

  async function createMeeting(title: string, from: string, to: string) {
    const res = await http()
      .post(`${API}/meetings`)
      .set(as('org'))
      .send({
        title,
        startAt: slot(from),
        endAt: slot(to),
        room: 'সম্মেলন কক্ষ',
        participantIds: [],
      })
      .expect(201);
    return (res.body as { id: string }).id;
  }

  async function seed(
    no: number,
    kind: Kind,
    meetingId: string,
    sizeMiB: number,
    uploadedAt: string,
  ): Promise<void> {
    const bytes = pdf(`file ${no}`);
    if (kind === 'NOTICE') {
      await http()
        .post(`${API}/meetings/${meetingId}/notice`)
        .set(as('org'))
        .attach('file', bytes, {
          filename: `notice-${no}.pdf`,
          contentType: 'application/pdf',
        })
        .expect(201);
    } else if (kind === 'ATTACHMENT') {
      await http()
        .post(`${API}/meetings/${meetingId}/attachments`)
        .set(as('org'))
        .field('name', `সংযুক্তি ${no}`)
        .attach('file', bytes, {
          filename: `attachment-${no}.pdf`,
          contentType: 'application/pdf',
        })
        .expect(201);
    } else {
      await http()
        .post(`${API}/meetings/${meetingId}/decision/files`)
        .set(as('org'))
        .attach('files', bytes, {
          filename: `minutes-${no}.pdf`,
          contentType: 'application/pdf',
        })
        .expect(201);
    }
    const repo = repoOf(kind);
    const known = new Set(files.map((f) => f.id));
    const stored = (await repo.find({ where: { meetingId } })).find(
      (r) => !known.has(r.id),
    )!;
    // Known size and upload date in the row (the cleanup reads only the rows; the bytes on disk are
    // a small real PDF, so a 1 GB limit can be crossed without writing gigabytes).
    await repo.update(stored.id, {
      size: sizeMiB * MiB,
      createdAt: new Date(uploadedAt),
    });
    const f: Seeded = {
      no,
      kind,
      meetingId,
      id: stored.id,
      storedName: stored.storedName,
      sizeMiB,
      realSize: stored.size,
      uploadedAt,
    };
    expect(existsSync(diskPath(f))).toBe(true);
    files.push(f);
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    ds = app.get(DataSource);
    expect(ds.options.database).toBe(CHECK_DB);
    storage = app.get(StorageService);
    config = app.get(ConfigService);
    decisionRoot = process.env.DECISION_UPLOAD_DIR!;

    const designationId = (
      await ds.getRepository(Designation).insert({
        nameBn: 'পদবি সংরক্ষণ',
        nameEn: 'Storage Check Officer',
        priority: 7,
      })
    ).identifiers[0].id as string;
    const passwordHash = await hashPassword(PASSWORD);
    const people: Array<[keyof typeof ids, UserRole, boolean]> = [
      ['org', UserRole.OFFICER, true],
      ['admin', UserRole.ADMIN, true],
      ['super', UserRole.SUPER_ADMIN, true],
      ['retired', UserRole.ADMIN, false],
    ];
    for (const [who, role, isActive] of people) {
      ids[who] = (
        await ds.getRepository(User).insert({
          loginEmail: `${who}@${DOMAIN}`,
          notificationEmail: `${who}@${DOMAIN}`,
          passwordHash,
          nameBn: `কর্মকর্তা ${who}`,
          nameEn: `Storage ${who}`,
          designationId,
          role,
          isActive,
          mustChangePassword: false,
        })
      ).identifiers[0].id as string;
    }
    for (const who of ['org', 'admin'] as const) {
      const res = await http()
        .post(`${API}/auth/login`)
        .send({ loginEmail: `${who}@${DOMAIN}`, password: PASSWORD })
        .expect(200);
      tokens[who] = (res.body as { accessToken: string }).accessToken;
    }

    meetings.completed = await createMeeting('সম্পন্ন সভা', '09:00', '10:00');
    meetings.cancelled = await createMeeting('বাতিল সভা', '11:00', '12:00');
    meetings.scheduled = await createMeeting('চলমান সভা', '14:00', '15:00');

    await seed(1, 'NOTICE', meetings.completed, 300, '2026-01-01T04:00:00Z');
    await seed(
      2,
      'ATTACHMENT',
      meetings.scheduled,
      300,
      '2026-01-02T04:00:00Z',
    );
    await seed(
      3,
      'ATTACHMENT',
      meetings.cancelled,
      100,
      '2026-01-03T04:00:00Z',
    );
    await seed(5, 'NOTICE', meetings.cancelled, 200, '2026-01-05T04:00:00Z');
    await seed(6, 'NOTICE', meetings.scheduled, 300, '2026-01-06T04:00:00Z');
    await seed(
      7,
      'ATTACHMENT',
      meetings.completed,
      100,
      '2026-01-07T04:00:00Z',
    );
    // Minutes need a started or completed meeting.
    await ds
      .getRepository(Meeting)
      .update(meetings.completed, { status: MeetingStatus.COMPLETED });
    await seed(4, 'MINUTES', meetings.completed, 200, '2026-01-04T04:00:00Z');
    await http()
      .post(`${API}/meetings/${meetings.cancelled}/cancel`)
      .set(as('org'))
      .send({ reason: 'সংরক্ষণ পরীক্ষা' })
      .expect(200);

    await http()
      .patch(`${API}/admin/settings`)
      .set(as('admin'))
      .send({
        storageLimitGb: 1,
        storageWarningPercent: 80,
        storageCleanupEnabled: false,
      })
      .expect(200);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('seed: 7 stored files, 1500 MiB used, all on disk', async () => {
    const res = await http()
      .get(`${API}/admin/settings/storage`)
      .set(as('admin'))
      .expect(200);
    expect(res.body).toMatchObject({
      usedBytes: 1500 * MiB,
      limitBytes: GiB,
      fileCount: 7,
      cleanupEnabled: false,
    });
    expect(files).toHaveLength(7);
    for (const f of files) expect(existsSync(diskPath(f))).toBe(true);
  });

  it('cleanup OFF: the preview and the nightly run remove nothing', async () => {
    expect(await preview()).toMatchObject({
      cleanupEnabled: false,
      usedBytes: 1500 * MiB,
      fileCount: 0,
      bytes: 0,
    });
    await nightly();
    for (const f of files) {
      expect((await row(f)).deletedAt).toBeNull();
      expect(existsSync(diskPath(f))).toBe(true);
    }
    expect(await audits(AuditAction.STORAGE_FILE_REMOVED)).toHaveLength(0);
    expect(await audits(AuditAction.STORAGE_CLEANUP_RUN)).toHaveLength(0);
    expect(await bells(NotificationType.STORAGE_OVER_LIMIT)).toHaveLength(0);
    // The warning does not depend on the cleanup: used 146 % >= 80 % → once to each active admin.
    const warnings = await bells(NotificationType.STORAGE_WARNING);
    expect(warnings.map((n) => n.userId).sort()).toEqual(
      [ids.admin, ids.super].sort(),
    );
  });

  describe('cleanup ON: the real nightly run', () => {
    let before: Awaited<ReturnType<typeof preview>>;

    beforeAll(async () => {
      await http()
        .patch(`${API}/admin/settings`)
        .set(as('admin'))
        .send({ storageCleanupEnabled: true })
        .expect(200);
      before = await preview();
      await nightly();
    });

    it('the preview (before the run) named 3 files / 600 MiB and deleted nothing itself', () => {
      expect(before).toEqual({
        cleanupEnabled: true,
        usedBytes: 1500 * MiB,
        limitBytes: GiB,
        fileCount: 3,
        bytes: 600 * MiB,
        usedAfterBytes: 900 * MiB,
        stillOverLimit: false,
      });
    });

    it('removed the oldest files of finished meetings until used <= limit; never a scheduled meeting file', async () => {
      const removed = [1, 3, 4];
      for (const f of files) {
        const r = await row(f);
        if (removed.includes(f.no)) {
          expect(r.deletedAt).not.toBeNull();
          expect(r.deletedReason).toBe('STORAGE_LIMIT');
          expect(existsSync(diskPath(f))).toBe(false);
        } else {
          expect(r.deletedAt).toBeNull();
          expect(r.deletedReason).toBeNull();
          expect(existsSync(diskPath(f))).toBe(true);
        }
      }
      // #2 (scheduled) is older than #3 and #4 but stays.
      expect(file(2).uploadedAt < file(3).uploadedAt).toBe(true);
      const usage = await http()
        .get(`${API}/admin/settings/storage`)
        .set(as('admin'))
        .expect(200);
      expect(usage.body).toMatchObject({ usedBytes: 900 * MiB, fileCount: 4 });
    });

    it('audit: one STORAGE_FILE_REMOVED per file (system actor) and one summary that matches the preview', async () => {
      const perFile = await audits(AuditAction.STORAGE_FILE_REMOVED);
      expect(perFile).toHaveLength(3);
      const byFile = new Map(
        perFile.map((a) => [(a.before as { fileId: string }).fileId, a]),
      );
      for (const no of [1, 3, 4]) {
        const f = file(no);
        const a = byFile.get(f.id)!;
        expect(a).toBeDefined();
        expect(a.actorId).toBeNull();
        expect(a.entityId).toBe(f.meetingId);
        expect(a.before).toEqual({
          fileId: f.id,
          kind: f.kind,
          size: f.sizeMiB * MiB,
          uploadedAt: new Date(f.uploadedAt).toISOString(),
          missingOnDisk: false,
        });
      }
      const runs = await audits(AuditAction.STORAGE_CLEANUP_RUN);
      expect(runs).toHaveLength(1);
      expect(runs[0].actorId).toBeNull();
      expect(runs[0].after).toEqual({
        count: 3,
        bytesFreed: 600 * MiB,
        usedBefore: 1500 * MiB,
        usedAfter: 900 * MiB,
        limitBytes: GiB,
        stillOverLimit: false,
      });
      // The preview said exactly what the run then did.
      const summary = runs[0].after as { count: number; bytesFreed: number };
      expect(summary.count).toBe(before.fileCount);
      expect(summary.bytesFreed).toBe(before.bytes);
    });

    it('downloads of the removed files answer 410 FILE_REMOVED_FOR_STORAGE; the others still work', async () => {
      for (const no of [1, 3, 4]) {
        const res = await download(file(no)).expect(410);
        expect(res.body).toMatchObject({ code: 'FILE_REMOVED_FOR_STORAGE' });
        expect((res.body as { message: string }).message).toBe(
          'জায়গা খালি করতে ফাইলটি মুছে ফেলা হয়েছে।',
        );
      }
      for (const no of [2, 5, 6, 7]) {
        // The download sends Content-Length from the row: the real size for this request only.
        const f = file(no);
        await repoOf(f.kind).update(f.id, { size: f.realSize });
        const res = await download(f)
          .buffer(true)
          .parse((r, done) => {
            const chunks: Buffer[] = [];
            r.on('data', (c: Buffer) => chunks.push(c));
            r.on('end', () => done(null, Buffer.concat(chunks)));
          })
          .expect(200);
        expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
        await repoOf(f.kind).update(f.id, { size: f.sizeMiB * MiB });
      }
      const minutes = await http()
        .get(`${API}/meetings/${meetings.completed}/decision`)
        .set(as('org'))
        .expect(200);
      // A removed minutes file still counts: the minutes stay Complete (§6.9).
      expect((minutes.body as { status: string }).status).toBe('COMPLETE');
    });

    it('the warning was sent only once today (not again after the run); no over-limit notice', async () => {
      expect(await bells(NotificationType.STORAGE_WARNING)).toHaveLength(2);
      expect(await bells(NotificationType.STORAGE_OVER_LIMIT)).toHaveLength(0);
      expect(await storage.checkWarning()).toBe(false);
      // The next Dhaka day it may be sent again.
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      expect(await storage.checkWarning(tomorrow)).toBe(true);
      expect(await bells(NotificationType.STORAGE_WARNING)).toHaveLength(4);
    });

    it('a second run below the limit does nothing', async () => {
      expect(await preview()).toMatchObject({ fileCount: 0, bytes: 0 });
      await nightly();
      expect(await audits(AuditAction.STORAGE_FILE_REMOVED)).toHaveLength(3);
      expect(await audits(AuditAction.STORAGE_CLEANUP_RUN)).toHaveLength(1);
    });
  });

  describe('still over the limit when only scheduled meeting files are left', () => {
    beforeAll(async () => {
      // #6 (scheduled) grows to 2000 MiB: used 2900 MiB, only #5 and #7 may still go.
      await ds
        .getRepository(MeetingNoticeFile)
        .update(file(6).id, { size: 2000 * MiB });
      await nightly();
      await nightly(); // same day: no second over-limit notice
    });

    it('removes every remaining finished-meeting file, keeps the scheduled ones, notifies the admins once', async () => {
      for (const no of [5, 7]) {
        expect((await row(file(no))).deletedReason).toBe('STORAGE_LIMIT');
        expect(existsSync(diskPath(file(no)))).toBe(false);
      }
      for (const no of [2, 6]) {
        expect((await row(file(no))).deletedAt).toBeNull();
        expect(existsSync(diskPath(file(no)))).toBe(true);
      }
      const over = await bells(NotificationType.STORAGE_OVER_LIMIT);
      expect(over.map((n) => n.userId).sort()).toEqual(
        [ids.admin, ids.super].sort(),
      );
      const runs = await audits(AuditAction.STORAGE_CLEANUP_RUN);
      expect(runs[1].after).toMatchObject({
        count: 2,
        bytesFreed: 300 * MiB,
        stillOverLimit: true,
      });
      const scheduledFiles = await ds.getRepository(MeetingAttachment).find({
        where: { meetingId: In([meetings.scheduled]) },
      });
      expect(scheduledFiles.every((f) => f.deletedAt === null)).toBe(true);
    });
  });
});
