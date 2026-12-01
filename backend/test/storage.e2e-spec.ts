/**
 * Release v1.23 part 1 e2e on the TEST database (SPEC.md §6.14): storage limit of meeting files.
 * - GET / PATCH /admin/settings with the three storage settings (ADMIN only, validation, audit);
 * - GET /admin/settings/storage (usage) and /admin/settings/storage/preview (nothing is deleted);
 * - a file removed by the cleanup (soft delete) shows `removed: true` and its download answers
 *   410 Gone (notice, other attachment, minutes).
 * The cleanup run itself is NOT started here: it would remove files of the other e2e files in the
 * shared test database. Its rules are covered by storage-rules.spec.ts / storage.service.spec.ts.
 * Own users, designation and day (140), so it never touches the other e2e files.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DateTime } from 'luxon';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, In } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { hashPassword } from '../src/common/utils/password';
import { AuditLog } from '../src/modules/audit/entities/audit-log.entity';
import { AuditAction } from '../src/modules/audit/enums/audit-action.enum';
import { MeetingAttachment } from '../src/modules/attachments/entities/meeting-attachment.entity';
import { MeetingDecisionFile } from '../src/modules/decisions/entities/meeting-decision-file.entity';
import { Designation } from '../src/modules/designations/entities/designation.entity';
import { Meeting } from '../src/modules/meetings/entities/meeting.entity';
import { MeetingStatus } from '../src/modules/meetings/enums/meeting-status.enum';
import { MeetingNoticeFile } from '../src/modules/notices/entities/meeting-notice-file.entity';
import { AppSetting } from '../src/modules/settings/entities/app-setting.entity';
import { User } from '../src/modules/users/entities/user.entity';
import { UserRole } from '../src/modules/users/enums/user-role.enum';

const API = '/api/v1';
const PASSWORD = 'E2ePass1234';
const ZONE = 'Asia/Dhaka';
const DOMAIN = 'e2e-v123.test';
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n',
  'latin1',
);
const STORAGE_KEYS = [
  'storageLimitGb',
  'storageWarningPercent',
  'storageCleanupEnabled',
  'storageWarningSentOn',
  'storageOverLimitSentOn',
];
const SHA = 'a'.repeat(64);

type Who = 'org' | 'member' | 'admin';

function slot(offset: number, hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return DateTime.now()
    .setZone(ZONE)
    .startOf('day')
    .plus({ days: offset })
    .set({ hour: h, minute: m })
    .toISO({ suppressMilliseconds: true })!;
}

describe('v1.23: storage limit settings, preview and removed files (e2e)', () => {
  let app: INestApplication<App>;
  let ds: DataSource;
  const ids = {} as Record<Who, string>;
  const tokens = {} as Record<Who, string>;
  let meetingId: string;
  const fakeRowIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const as = (who: Who) => ({ Authorization: `Bearer ${tokens[who]}` });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    ds = app.get(DataSource);
    expect(ds.options.database).toMatch(/_test$/);
    await ds.getRepository(AppSetting).delete({ key: In(STORAGE_KEYS) });

    const designationId = (
      await ds.getRepository(Designation).insert({
        nameBn: 'পদবি V123',
        nameEn: 'V123 Officer',
        priority: 7,
      })
    ).identifiers[0].id as string;
    const passwordHash = await hashPassword(PASSWORD);
    const people: Array<[Who, UserRole]> = [
      ['org', UserRole.OFFICER],
      ['member', UserRole.OFFICER],
      ['admin', UserRole.ADMIN],
    ];
    for (const [who, role] of people) {
      ids[who] = (
        await ds.getRepository(User).insert({
          loginEmail: `${who}@${DOMAIN}`,
          notificationEmail: `${who}@${DOMAIN}`,
          passwordHash,
          nameBn: `কর্মকর্তা ${who}`,
          nameEn: `V123 ${who}`,
          designationId,
          role,
          mustChangePassword: false,
        })
      ).identifiers[0].id as string;
      const res = await http()
        .post(`${API}/auth/login`)
        .send({ loginEmail: `${who}@${DOMAIN}`, password: PASSWORD });
      tokens[who] = (res.body as { accessToken: string }).accessToken;
    }

    const res = await http()
      .post(`${API}/meetings`)
      .set(as('org'))
      .send({
        title: 'সংরক্ষণ পরীক্ষা সভা',
        startAt: slot(140, '10:00'),
        endAt: slot(140, '11:00'),
        room: 'সম্মেলন কক্ষ',
        participantIds: [ids.member],
      })
      .expect(201);
    meetingId = (res.body as { id: string }).id;
    await http()
      .post(`${API}/meetings/${meetingId}/notice`)
      .set(as('org'))
      .attach('file', PDF, {
        filename: 'notice.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);
  });

  afterAll(async () => {
    if (fakeRowIds.length) {
      await ds.getRepository(MeetingAttachment).delete({ id: In(fakeRowIds) });
      await ds
        .getRepository(MeetingDecisionFile)
        .delete({ id: In(fakeRowIds) });
    }
    await ds.getRepository(AppSetting).delete({ key: In(STORAGE_KEYS) });
    await app.close();
  });

  describe('settings', () => {
    it.each(['org', 'member'] as const)(
      '%s (not an admin) gets 403 on every storage endpoint',
      async (who) => {
        await http().get(`${API}/admin/settings`).set(as(who)).expect(403);
        await http()
          .patch(`${API}/admin/settings`)
          .set(as(who))
          .send({ storageLimitGb: 5 })
          .expect(403);
        await http()
          .get(`${API}/admin/settings/storage`)
          .set(as(who))
          .expect(403);
        await http()
          .get(`${API}/admin/settings/storage/preview`)
          .set(as(who))
          .expect(403);
      },
    );

    it('defaults: 100 GB, 80 %, cleanup on', async () => {
      const res = await http()
        .get(`${API}/admin/settings`)
        .set(as('admin'))
        .expect(200);
      expect(res.body).toMatchObject({
        storageLimitGb: 100,
        storageWarningPercent: 80,
        storageCleanupEnabled: true,
      });
    });

    it.each([
      [{ storageLimitGb: 0 }],
      [{ storageLimitGb: 10001 }],
      [{ storageLimitGb: 1.5 }],
      [{ storageWarningPercent: 0 }],
      [{ storageWarningPercent: 101 }],
      [{ storageCleanupEnabled: 'yes' }],
      [{}],
    ])('refuses %j (400)', async (body) => {
      await http()
        .patch(`${API}/admin/settings`)
        .set(as('admin'))
        .send(body)
        .expect(400);
    });

    it('saves the storage settings and audits SETTING_CHANGED', async () => {
      const res = await http()
        .patch(`${API}/admin/settings`)
        .set(as('admin'))
        .send({
          storageLimitGb: 1,
          storageWarningPercent: 90,
          storageCleanupEnabled: false,
        })
        .expect(200);
      expect(res.body).toMatchObject({
        storageLimitGb: 1,
        storageWarningPercent: 90,
        storageCleanupEnabled: false,
      });
      const entries = await ds.getRepository(AuditLog).findBy({
        action: AuditAction.SETTING_CHANGED,
        actorId: ids.admin,
      });
      const keys = entries.map((e) => (e.after as { key: string }).key);
      expect(keys).toEqual(
        expect.arrayContaining([
          'storageLimitGb',
          'storageWarningPercent',
          'storageCleanupEnabled',
        ]),
      );
    });
  });

  describe('usage and preview', () => {
    it('usage counts the stored files', async () => {
      const res = await http()
        .get(`${API}/admin/settings/storage`)
        .set(as('admin'))
        .expect(200);
      const body = res.body as {
        usedBytes: number;
        limitBytes: number;
        fileCount: number;
        usedPercent: number;
        warningPercent: number;
        cleanupEnabled: boolean;
      };
      expect(body.usedBytes).toBeGreaterThanOrEqual(PDF.length);
      expect(body.fileCount).toBeGreaterThanOrEqual(1);
      expect(body.limitBytes).toBe(1024 ** 3);
      expect(body.warningPercent).toBe(90);
      expect(body.cleanupEnabled).toBe(false);
    });

    it('preview: cleanup OFF → nothing would be removed', async () => {
      const res = await http()
        .get(`${API}/admin/settings/storage/preview`)
        .set(as('admin'))
        .expect(200);
      expect(res.body).toMatchObject({
        cleanupEnabled: false,
        fileCount: 0,
        bytes: 0,
      });
    });

    it('preview: over the limit with cleanup ON → files of finished meetings, nothing deleted', async () => {
      await ds
        .getRepository(Meeting)
        .update(meetingId, { status: MeetingStatus.COMPLETED });
      // A large (fake) attachment row puts the test database above the 1 GB limit.
      const big = await ds.getRepository(MeetingAttachment).save(
        ds.getRepository(MeetingAttachment).create({
          meetingId,
          name: 'বড় ফাইল',
          originalName: 'big.pdf',
          storedName: '00000000-0000-4000-8000-000000000123.pdf',
          mime: 'application/pdf',
          size: 1_200_000_000,
          sha256: SHA,
          uploadedById: ids.org,
        }),
      );
      fakeRowIds.push(big.id);
      await http()
        .patch(`${API}/admin/settings`)
        .set(as('admin'))
        .send({ storageCleanupEnabled: true })
        .expect(200);

      const res = await http()
        .get(`${API}/admin/settings/storage/preview`)
        .set(as('admin'))
        .expect(200);
      const body = res.body as {
        fileCount: number;
        bytes: number;
        usedAfterBytes: number;
        stillOverLimit: boolean;
      };
      expect(body.fileCount).toBeGreaterThanOrEqual(1);
      expect(body.bytes).toBeGreaterThan(0);
      expect(body.stillOverLimit).toBe(false);
      // Nothing was deleted.
      const row = await ds
        .getRepository(MeetingAttachment)
        .findOneByOrFail({ id: big.id });
      expect(row.deletedAt).toBeNull();

      // Switch the cleanup off again: the real nightly job never runs in tests anyway.
      await http()
        .patch(`${API}/admin/settings`)
        .set(as('admin'))
        .send({ storageCleanupEnabled: false })
        .expect(200);
    });
  });

  describe('a file removed by the storage cleanup', () => {
    const gone = new Date('2026-12-01T20:00:00Z');

    it('notice: removed in the detail, download 410 with the clear message', async () => {
      await ds
        .getRepository(MeetingNoticeFile)
        .update(
          { meetingId },
          { deletedAt: gone, deletedReason: 'STORAGE_LIMIT' },
        );
      const detail = await http()
        .get(`${API}/meetings/${meetingId}`)
        .set(as('member'))
        .expect(200);
      expect(detail.body).toMatchObject({
        hasNotice: true,
        noticeRemoved: true,
        notice: { removed: true },
      });
      const res = await http()
        .get(`${API}/meetings/${meetingId}/notice`)
        .set(as('member'))
        .expect(410);
      expect(res.body).toMatchObject({ code: 'FILE_REMOVED_FOR_STORAGE' });
      const en = await http()
        .get(`${API}/meetings/${meetingId}/notice`)
        .set(as('member'))
        .set('Accept-Language', 'en')
        .expect(410);
      expect((en.body as { message: string }).message).toBe(
        'This file was removed to free up storage.',
      );
    });

    it('other attachment: listed with removed true, download 410', async () => {
      const row = await ds.getRepository(MeetingAttachment).save(
        ds.getRepository(MeetingAttachment).create({
          meetingId,
          name: 'পুরোনো সংযুক্তি',
          originalName: 'old.pdf',
          storedName: '00000000-0000-4000-8000-000000000124.pdf',
          mime: 'application/pdf',
          size: 100,
          sha256: SHA,
          uploadedById: ids.org,
          deletedAt: gone,
          deletedReason: 'STORAGE_LIMIT',
        }),
      );
      fakeRowIds.push(row.id);
      const list = await http()
        .get(`${API}/meetings/${meetingId}/attachments`)
        .set(as('member'))
        .expect(200);
      const items = (
        list.body as { items: Array<{ id: string; removed: boolean }> }
      ).items;
      expect(items.find((i) => i.id === row.id)?.removed).toBe(true);
      await http()
        .get(`${API}/meetings/${meetingId}/attachments/${row.id}`)
        .set(as('member'))
        .expect(410);
    });

    it('minutes: file listed with removed true (status stays COMPLETE), download 410', async () => {
      const row = await ds.getRepository(MeetingDecisionFile).save(
        ds.getRepository(MeetingDecisionFile).create({
          meetingId,
          uploadedById: ids.member,
          originalName: 'minutes.pdf',
          storedName: '00000000-0000-4000-8000-000000000125.pdf',
          mime: 'application/pdf',
          size: 100,
          sha256: SHA,
          deletedAt: gone,
          deletedReason: 'STORAGE_LIMIT',
        }),
      );
      fakeRowIds.push(row.id);
      const detail = await http()
        .get(`${API}/meetings/${meetingId}/decision`)
        .set(as('member'))
        .expect(200);
      const body = detail.body as {
        status: string;
        meeting: { decisionFilesRemoved: boolean };
        files: Array<{ id: string; removed: boolean }>;
      };
      expect(body.status).toBe('COMPLETE');
      expect(body.files.find((f) => f.id === row.id)?.removed).toBe(true);
      await http()
        .get(`${API}/meetings/${meetingId}/decision/files/${row.id}`)
        .set(as('member'))
        .expect(410);
    });
  });
});
