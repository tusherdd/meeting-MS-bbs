/**
 * Steps 9–10 e2e: reports (JSON + PDF), admin stats, audit-log API and hardening headers.
 * Runs on the TEST database; Puppeteer renders real PDFs.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DateTime } from 'luxon';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { hashPassword } from '../src/common/utils/password';
import { AuditLog } from '../src/modules/audit/entities/audit-log.entity';
import { AuditAction } from '../src/modules/audit/enums/audit-action.enum';
import { Designation } from '../src/modules/designations/entities/designation.entity';
import { PdfService } from '../src/modules/reports/pdf/pdf.service';
import { User } from '../src/modules/users/entities/user.entity';
import { UserRole } from '../src/modules/users/enums/user-role.enum';
import { Wing } from '../src/modules/wings/entities/wing.entity';

const API = '/api/v1';
const PASSWORD = 'E2ePass1234';
const ZONE = 'Asia/Dhaka';

/** Collects a binary body (supertest would otherwise try to parse it). */
function binary(
  res: request.Response,
  cb: (err: Error | null, body: Buffer) => void,
): void {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

describe('Reports, admin stats, audit log, hardening (e2e)', () => {
  let app: INestApplication<App>;
  let ds: DataSource;
  const tokens: Record<'officer' | 'colleague' | 'admin', string> = {} as never;
  const ids: Record<'officer' | 'colleague' | 'admin', string> = {} as never;
  // A day 20 days ahead (Dhaka), so meetings are in the future.
  const day = DateTime.now().setZone(ZONE).startOf('day').plus({ days: 20 });
  const at = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return day
      .set({ hour: h, minute: m })
      .toISO({ suppressMilliseconds: true })!;
  };
  const dateParam = day.toFormat('yyyy-MM-dd');
  // The wing of this file's officers; filters the month PDF to this file's meetings.
  let reportWingId: string;

  const http = () => request(app.getHttpServer());
  const as = (who: keyof typeof tokens) => ({
    Authorization: `Bearer ${tokens[who]}`,
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    ds = app.get(DataSource);
    expect(ds.options.database).toMatch(/_test$/);

    const designationId = (
      await ds.getRepository(Designation).insert({
        nameBn: 'রিপোর্ট পদবি',
        nameEn: 'E2ER Designation',
        priority: 5,
      })
    ).identifiers[0].id as string;
    const wingId = (
      await ds
        .getRepository(Wing)
        .insert({ nameBn: 'রিপোর্ট উইং', nameEn: 'E2ER Wing' })
    ).identifiers[0].id as string;
    reportWingId = wingId;
    const passwordHash = await hashPassword(PASSWORD);
    for (const [who, role] of [
      ['officer', UserRole.OFFICER],
      ['colleague', UserRole.OFFICER],
      ['admin', UserRole.ADMIN],
    ] as const) {
      ids[who] = (
        await ds.getRepository(User).insert({
          loginEmail: `${who}@e2e-reports.test`,
          notificationEmail: `${who}@e2e-reports.test`,
          passwordHash,
          nameBn: `রিপোর্ট ${who}`,
          nameEn: `E2ER ${who}`,
          designationId,
          wingId,
          role,
          mustChangePassword: false,
        })
      ).identifiers[0].id as string;
      const res = await http()
        .post(`${API}/auth/login`)
        .send({ loginEmail: `${who}@e2e-reports.test`, password: PASSWORD });
      tokens[who] = (res.body as { accessToken: string }).accessToken;
    }

    // officer organizes 2 (one cancelled), attends 1 organized by colleague
    const make = (
      who: keyof typeof tokens,
      start: string,
      end: string,
      title: string,
      participants: string[] = [],
    ) =>
      http()
        .post(`${API}/meetings`)
        .set(as(who))
        .send({
          title,
          startAt: at(start),
          endAt: at(end),
          room: 'সম্মেলন কক্ষ',
          participantIds: participants,
        })
        .expect(201);
    await make('officer', '09:00', '10:30', '<b>রিপোর্ট</b> সভা এক');
    const cancelled = await make('officer', '11:00', '12:00', 'বাতিল হবে');
    await http()
      .post(`${API}/meetings/${(cancelled.body as { id: string }).id}/cancel`)
      .set(as('officer'))
      .send({ reason: 'পরীক্ষা' })
      .expect(200);
    await make('colleague', '14:00', '15:00', 'সহকর্মীর সভা', [ids.officer]);
  });

  afterAll(async () => {
    await app.close(); // also closes the PDF browser
  });

  // ---------------------------------------------------------------- reports

  describe('reports', () => {
    it('GET /reports/me: summary math and paginated list', async () => {
      const res = await http()
        .get(`${API}/reports/me`)
        .query({ period: 'day', date: dateParam, limit: 2 })
        .set(as('officer'))
        .expect(200);
      expect(res.body).toMatchObject({
        period: { period: 'day', date: dateParam },
        officer: { id: ids.officer, designationBn: 'রিপোর্ট পদবি' },
        summary: {
          totalMeetings: 3,
          organized: 2,
          attended: 1,
          byStatus: { SCHEDULED: 2, COMPLETED: 0, CANCELLED: 1 },
          totalHours: 2.5, // 1.5 + 1.0; the cancelled hour is not counted
          byDay: [{ date: dateParam, meetings: 3, hours: 2.5 }],
        },
        meetings: { total: 3, page: 1, limit: 2, totalPages: 2 },
      });
      const items = (
        res.body as { meetings: { items: Array<{ myRole: string }> } }
      ).meetings.items;
      expect(items.map((i) => i.myRole)).toEqual(['ORGANIZER', 'ORGANIZER']);
    });

    it('rejects bad period/date with 400', async () => {
      await http()
        .get(`${API}/reports/me`)
        .query({ period: 'decade' })
        .set(as('officer'))
        .expect(400);
      // v1.15: the fiscal year was removed; old calls get a clear 400 (JSON and PDF, me and office).
      for (const [path, who] of [
        ['/reports/me', 'officer'],
        ['/reports/me/pdf', 'officer'],
        ['/reports/office', 'admin'],
        ['/reports/office/pdf', 'admin'],
      ] as const) {
        const res = await http()
          .get(`${API}${path}`)
          .query({ period: 'fiscal-year' })
          .set(as(who))
          .expect(400);
        expect(res.body).toMatchObject({ code: 'PERIOD_INVALID' });
        expect(JSON.stringify(res.body)).toContain(
          'fiscal-year আর সমর্থিত নয়।',
        );
      }
      await http()
        .get(`${API}/reports/me`)
        .query({ date: '2026-02-30' })
        .set(as('officer'))
        .expect(400);
    });

    it('v1.15 custom range ?from=&to= (both days inclusive, max 2 years)', async () => {
      // A one-day range equals the day report.
      const res = await http()
        .get(`${API}/reports/me`)
        .query({ from: dateParam, to: dateParam })
        .set(as('officer'))
        .expect(200);
      expect(res.body).toMatchObject({
        period: { period: 'custom', date: dateParam },
        summary: { totalMeetings: 3, totalHours: 2.5 },
      });

      const bad = async (query: Record<string, string>, code: string) => {
        for (const path of ['/reports/me', '/reports/me/pdf']) {
          const r = await http()
            .get(`${API}${path}`)
            .query(query)
            .set(as('officer'))
            .expect(400);
          expect(r.body).toMatchObject({ code });
        }
      };
      await bad(
        { from: '2026-11-02', to: '2026-11-01' },
        'RANGE_END_BEFORE_START',
      );
      await bad({ from: '2025-01-01', to: '2027-01-01' }, 'RANGE_TOO_LONG');
      await bad({ from: '2026-11-01' }, 'RANGE_INCOMPLETE');
      // Exactly two years is allowed (office report too).
      await http()
        .get(`${API}/reports/office`)
        .query({ from: '2025-01-01', to: '2026-12-31' })
        .set(as('admin'))
        .expect(200);

      // PDF: the plain title "… — কর্মসূচি" and the chosen dates as সময়কাল.
      const spy = jest.spyOn(app.get(PdfService), 'render');
      const pdf = await http()
        .get(`${API}/reports/me/pdf`)
        .query({ from: '2026-11-01', to: '2026-12-15' })
        .set(as('officer'))
        .buffer(true)
        .parse(binary)
        .expect(200);
      const html = spy.mock.calls[0][0];
      spy.mockRestore();
      expect(html).toContain('বাংলাদেশ পরিসংখ্যান ব্যুরো — কর্মসূচি');
      expect(html).toContain('১ নভেম্বর ২০২৬ – ১৫ ডিসেম্বর ২০২৬');
      expect(pdf.headers['content-disposition']).toBe(
        'inline; filename="meeting-report-2026-11-01_2026-12-15.pdf"',
      );
    }, 60_000);

    it('GET /reports/me/pdf returns a real PDF, inline (v1.17) with a safe file name and nosniff', async () => {
      const spy = jest.spyOn(app.get(PdfService), 'render');
      const res = await http()
        .get(`${API}/reports/me/pdf`)
        .query({ period: 'day', date: dateParam })
        .set(as('officer'))
        .buffer(true)
        .parse(binary)
        .expect(200);
      // v1.14 "কর্মসূচি": title per period, the downloading officer with "জনাব", no "মহোদয়"
      // for priority 5, cancelled meetings left out, one table, titles escaped.
      const html = spy.mock.calls[0][0];
      spy.mockRestore();
      expect(html).toContain('বাংলাদেশ পরিসংখ্যান ব্যুরো — দৈনিক কর্মসূচি');
      expect(html).toContain('<td>জনাব রিপোর্ট officer</td>');
      expect(html).toContain('<td>রিপোর্ট পদবি</td>');
      expect(html).not.toContain('মহোদয়');
      expect(html).toContain('&lt;b&gt;রিপোর্ট&lt;/b&gt; সভা এক');
      expect(html).toContain('সহকর্মীর সভা');
      expect(html).not.toContain('বাতিল হবে');
      expect(html).toContain('<td class="date" rowspan="2">');
      expect(html).not.toContain('সভা প্রতিবেদন');
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toBe(
        `inline; filename="meeting-report-${dateParam}.pdf"`,
      );
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      const pdf = res.body as Buffer;
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.length).toBeGreaterThan(5000);
      // Embedded fonts (owner decisions 2026-11-14/15): NikoshBAN for Bangla, Tinos for English.
      expect(pdf.includes('NikoshBAN')).toBe(true);
      expect(pdf.includes('Tinos')).toBe(true);
      expect(pdf.includes('NotoSansBengali')).toBe(false);
    }, 60_000);

    it('office report: an officer whose designation has no office report access gets 403 (JSON and PDF)', async () => {
      await http().get(`${API}/reports/office`).set(as('officer')).expect(403);
      await http()
        .get(`${API}/reports/office/pdf`)
        .set(as('officer'))
        .expect(403);
    });

    it('GET /reports/office (v1.15): cards, wing list, top participants; PDF works and is audited', async () => {
      const res = await http()
        .get(`${API}/reports/office`)
        .query({ period: 'day', date: dateParam })
        .set(as('admin'))
        .expect(200);
      expect(res.body).toMatchObject({
        scope: 'OFFICE',
        wing: null,
        officer: null,
        cards: {
          total: 3,
          scheduled: 2,
          completed: 0,
          cancelled: 1,
          hours: 2.5,
        },
        wings: [
          { nameBn: 'রিপোর্ট উইং', meetings: 3, cancelled: 1, hours: 2.5 },
        ],
        meetings: { total: 3 },
      });
      const top = (
        res.body as {
          topParticipants: Array<{ userId: string; meetings: number }>;
        }
      ).topParticipants;
      // Every role counts, cancelled meetings do not: officer organizes 1 + attends 1.
      expect(top[0]).toMatchObject({ userId: ids.officer, meetings: 2 });
      expect(top.find((t) => t.userId === ids.colleague)).toMatchObject({
        meetings: 1,
      });

      const spy = jest.spyOn(app.get(PdfService), 'render');
      const pdf = await http()
        .get(`${API}/reports/office/pdf`)
        // Filtered to this file's wing: the PDF holds only page 1 of the list (SPEC.md §6.10), and in
        // a month other e2e files also create meetings, which could push this file's rows to page 2.
        .query({
          period: 'month',
          date: dateParam,
          organizerWingId: reportWingId,
        })
        .set(as('admin'))
        .buffer(true)
        .parse(binary)
        .expect(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      const html = spy.mock.calls[0][0];
      spy.mockRestore();
      expect(html).toContain('বাংলাদেশ পরিসংখ্যান ব্যুরো — অফিস রিপোর্ট');
      expect(html).toContain('<td>জনাব রিপোর্ট admin</td>');
      expect(html).toContain('সহকর্মীর সভা');
      expect(pdf.headers['content-disposition']).toMatch(
        /^inline; filename="office-report-\d{4}-\d{2}\.pdf"$/,
      );
      const audit = await ds.getRepository(AuditLog).findOne({
        where: {
          actorId: ids.admin,
          action: AuditAction.OFFICE_REPORT_EXPORTED,
        },
        order: { createdAt: 'DESC' },
      });
      expect(audit?.after).toMatchObject({ period: 'month', page: 1 });
    }, 60_000);
  });

  // ---------------------------------------------------------------- admin API

  describe('admin stats and audit log', () => {
    it('GET /admin/stats (ADMIN only)', async () => {
      await http().get(`${API}/admin/stats`).set(as('officer')).expect(403);
      const res = await http()
        .get(`${API}/admin/stats`)
        .set(as('admin'))
        .expect(200);
      const body = res.body as {
        users: {
          total: number;
          active: number;
          inactive: number;
          admins: number;
        };
        meetings: { today: number; thisWeek: number };
        pendingConflicts: number;
        pendingChangeRequests: number;
        failedMails: number;
      };
      expect(body.users.total).toBe(body.users.active + body.users.inactive);
      expect(body.users.admins).toBeGreaterThanOrEqual(1);
      for (const n of [
        body.meetings.today,
        body.meetings.thisWeek,
        body.pendingConflicts,
        body.pendingChangeRequests,
        body.failedMails,
      ]) {
        expect(Number.isInteger(n)).toBe(true);
      }
    });

    it('GET /audit-logs filters, newest first, and redacts secrets and phone numbers', async () => {
      await ds.getRepository(AuditLog).save(
        Object.assign(new AuditLog(), {
          actorId: ids.admin,
          action: AuditAction.USER_UPDATE,
          entityType: 'user',
          entityId: ids.officer,
          before: { mobile: '01712345678', passwordHash: '$argon2id$secret' },
          after: {
            mobile: '01812345678',
            note: 'নতুন নম্বর 01912345678',
            token: 'abc',
          },
        }),
      );
      await http().get(`${API}/audit-logs`).set(as('officer')).expect(403);
      const res = await http()
        .get(`${API}/audit-logs`)
        .query({ action: 'USER_UPDATE', entityId: ids.officer })
        .set(as('admin'))
        .expect(200);
      const [item] = (res.body as { items: Array<Record<string, unknown>> })
        .items;
      expect(item).toMatchObject({
        action: 'USER_UPDATE',
        actor: { id: ids.admin },
        before: { mobile: '***678', passwordHash: '[REDACTED]' },
        after: {
          mobile: '***678',
          note: 'নতুন নম্বর ***678',
          token: '[REDACTED]',
        },
      });
      expect(JSON.stringify(res.body)).not.toMatch(
        /01712345678|argon2id|"abc"/,
      );

      const meetings = await http()
        .get(`${API}/audit-logs`)
        .query({ action: 'MEETING_CREATE', actorId: ids.officer })
        .set(as('admin'))
        .expect(200);
      const list = meetings.body as {
        items: Array<{ createdAt: string }>;
        total: number;
      };
      expect(list.total).toBe(2);
      expect(
        new Date(list.items[0].createdAt) >= new Date(list.items[1].createdAt),
      ).toBe(true);
    });
  });

  // ---------------------------------------------------------------- hardening

  describe('hardening', () => {
    it('v1.24: no X-Request-Id and no body requestId for anonymous, officer or admin (also a client-sent id is not echoed)', async () => {
      const res = await http()
        .get(`${API}/nope`)
        .set('X-Request-Id', 'client-req-12345')
        .expect(404);
      expect(res.headers['x-request-id']).toBeUndefined();
      expect(res.body).toMatchObject({ statusCode: 404 });
      expect(res.body).not.toHaveProperty('requestId');
      const fresh = await http().get(`${API}/health`);
      expect(fresh.headers['x-request-id']).toBeUndefined();
      for (const who of ['officer', 'admin'] as const) {
        const ok = await http().get(`${API}/auth/me`).set(as(who)).expect(200);
        expect(ok.headers['x-request-id']).toBeUndefined();
        const bad = await http()
          .get(`${API}/meetings/00000000-0000-4000-8000-000000000000`)
          .set(as(who))
          .expect(404);
        expect(bad.headers['x-request-id']).toBeUndefined();
        expect(bad.body).not.toHaveProperty('requestId');
      }
    });

    it('security headers: CSP, no HSTS outside production, nosniff, frame-ancestors none', async () => {
      const res = await http().get(`${API}/health`);
      expect(res.headers['content-security-policy']).toContain(
        "default-src 'self'",
      );
      expect(res.headers['content-security-policy']).toContain(
        "frame-ancestors 'none'",
      );
      expect(res.headers['strict-transport-security']).toBeUndefined();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    });
  });
});
