/**
 * v1.24 part 3 (SPEC.md §6.7, §6.15): the guest directory "অতিথি তালিকা".
 * - every guest added to a meeting goes into the directory (dedupe: email, else name + organization);
 * - email optional: a guest without one gets no mail; only the name is required;
 * - autocomplete: officers never get email / phone; picking an entry links it and the server uses
 *   the stored address (hidden from non-admins on the meeting page, kept on edit);
 * - admin only: list, edit, merge, delete (403 for others), audited; past meetings never change.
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
import { GuestContact } from '../src/modules/guests/entities/guest-contact.entity';
import { EmailOutbox } from '../src/modules/mail/entities/email-outbox.entity';
import { MeetingGuest } from '../src/modules/meetings/entities/meeting-guest.entity';
import { User } from '../src/modules/users/entities/user.entity';
import { UserRole } from '../src/modules/users/enums/user-role.enum';

const API = '/api/v1';
const PASSWORD = 'E2ePass1234';
const ZONE = 'Asia/Dhaka';
const DOMAIN = 'e2e-v124-guests.test';
const GUEST_DOMAIN = 'guest-v124.test';
const YA = 'য়';
const REPRESENTATIVE = `পরিকল্পনা মন্ত্রণাল${YA}ের একজন প্রতিনিধি`;

type Who = 'org' | 'org2' | 'admin' | 'super';

interface GuestOut {
  id: string;
  name: string;
  designation: string | null;
  organization: string | null;
  email: string | null;
  hasEmail: boolean;
  guestContactId: string | null;
  isChair: boolean;
}
interface Detail {
  id: string;
  guests: GuestOut[];
}

function slot(day: number, hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return DateTime.now()
    .setZone(ZONE)
    .startOf('day')
    .plus({ days: day })
    .set({ hour: h, minute: m })
    .toISO({ suppressMilliseconds: true })!;
}

describe('v1.24 guest directory (e2e)', () => {
  let app: INestApplication<App>;
  let ds: DataSource;
  const tokens = {} as Record<Who, string>;
  const http = () => request(app.getHttpServer());
  const as = (who: Who) => ({ Authorization: `Bearer ${tokens[who]}` });
  let day = 70;
  const create = (who: Who, guests: unknown[], title = 'অতিথি তালিকার সভা') => {
    day += 1;
    return http()
      .post(`${API}/meetings`)
      .set(as(who))
      .send({
        title,
        startAt: slot(day, '10:00'),
        endAt: slot(day, '11:00'),
        room: 'কক্ষ ৫০১',
        guests,
      });
  };
  const detail = (res: request.Response) => res.body as Detail;
  const contacts = () => ds.getRepository(GuestContact).find();
  const mailsTo = (email: string) =>
    ds.getRepository(EmailOutbox).findBy({ to: email });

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
      await ds
        .getRepository(Designation)
        .insert({ nameBn: 'অতিথি পদবি', nameEn: 'V124G Officer', priority: 7 })
    ).identifiers[0].id as string;
    const passwordHash = await hashPassword(PASSWORD);
    const people: Array<[Who, UserRole, string | null]> = [
      ['org', UserRole.OFFICER, designationId],
      ['org2', UserRole.OFFICER, designationId],
      ['admin', UserRole.ADMIN, designationId],
      ['super', UserRole.SUPER_ADMIN, null],
    ];
    for (const [who, role, desig] of people) {
      await ds.getRepository(User).insert({
        loginEmail: `${who}@${DOMAIN}`,
        notificationEmail: `${who}@${DOMAIN}`,
        passwordHash,
        nameBn: `অতিথি পরীক্ষা ${who}`,
        nameEn: `V124G ${who}`,
        designationId: desig,
        role,
        mustChangePassword: false,
      });
      const res = await http()
        .post(`${API}/auth/login`)
        .send({ loginEmail: `${who}@${DOMAIN}`, password: PASSWORD })
        .expect(200);
      tokens[who] = (res.body as { accessToken: string }).accessToken;
    }
  });

  afterAll(async () => {
    await app.close();
  });

  describe('meeting guests: only the name is required', () => {
    it('a guest with just a name (exactly as written) is saved, linked and gets no mail', async () => {
      const res = await create('org', [
        { name: `  ${REPRESENTATIVE} ` },
      ]).expect(201);
      const [g] = detail(res).guests;
      expect(g).toMatchObject({
        name: REPRESENTATIVE,
        designation: null,
        organization: null,
        email: null,
        hasEmail: false,
      });
      expect(g.guestContactId).toBeTruthy();
      const outbox = await ds
        .getRepository(EmailOutbox)
        .createQueryBuilder('o')
        .where('o.text LIKE :n', { n: `%${REPRESENTATIVE}%` })
        .getCount();
      expect(outbox).toBe(0);
      const entry = await ds
        .getRepository(GuestContact)
        .findOneBy({ id: g.guestContactId! });
      expect(entry).toMatchObject({
        name: REPRESENTATIVE,
        email: null,
        useCount: 1,
      });
    });

    it('designation, organization and email are optional; empty strings become null', async () => {
      const res = await create('org', [
        { name: 'নাম শুধু', designation: '', organization: '  ', email: '' },
      ]).expect(201);
      expect(detail(res).guests[0]).toMatchObject({
        designation: null,
        organization: null,
        email: null,
      });
    });

    it('a guest with an email still gets the invitation mail', async () => {
      await create('org', [
        { name: 'ড. মেইল অতিথি', email: `mail@${GUEST_DOMAIN}` },
      ]).expect(201);
      expect(await mailsTo(`mail@${GUEST_DOMAIN}`)).toHaveLength(1);
    });
  });

  describe('dedupe order: email first, then name + organization', () => {
    it('same email → the same entry (fills empty fields, counts the use)', async () => {
      await create('org', [
        { name: 'ফারহানা ইসলাম', email: `farhana@${GUEST_DOMAIN}` },
      ]).expect(201);
      await create('org2', [
        {
          name: 'ড. ফারহানা ইসলাম (অন্য বানান)',
          designation: 'যুগ্মসচিব',
          organization: `পরিকল্পনা মন্ত্রণাল${YA}`,
          email: `FARHANA@${GUEST_DOMAIN}`,
        },
      ]).expect(201);
      const rows = (await contacts()).filter(
        (c) => c.email === `farhana@${GUEST_DOMAIN}`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        name: 'ফারহানা ইসলাম', // the stored name is never overwritten
        designation: 'যুগ্মসচিব', // empty field filled
        useCount: 2,
      });
    });

    it('no email: same name key + organization → the same entry; an email given later is filled in', async () => {
      await create('org', [
        { name: 'কামাল  হোসেন', organization: 'ইআরডি' },
      ]).expect(201);
      await create('org', [
        {
          name: 'কামাল হোসেন।',
          organization: 'ইআরডি',
          email: `kamal@${GUEST_DOMAIN}`,
        },
      ]).expect(201);
      const rows = (await contacts()).filter(
        (c) => c.nameKey === 'কামাল হোসেন',
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        email: `kamal@${GUEST_DOMAIN}`,
        useCount: 2,
      });
    });

    it('same name, other organization → a different entry', async () => {
      await create('org', [
        { name: 'কামাল হোসেন', organization: 'অর্থ বিভাগ' },
      ]).expect(201);
      const rows = (await contacts()).filter(
        (c) => c.nameKey === 'কামাল হোসেন',
      );
      expect(rows).toHaveLength(2);
    });

    it('a name of punctuation only (empty name key) never matches another one', async () => {
      await create('org', [{ name: '—' }]).expect(201);
      await create('org', [{ name: '...' }]).expect(201);
      const rows = (await contacts()).filter((c) => c.nameKey === '');
      expect(rows).toHaveLength(2);
    });

    it('a name match with another email is a different person', async () => {
      await create('org', [
        {
          name: 'কামাল হোসেন',
          organization: 'ইআরডি',
          email: `kamal2@${GUEST_DOMAIN}`,
        },
      ]).expect(201);
      const rows = (await contacts()).filter(
        (c) => c.nameKey === 'কামাল হোসেন' && c.organizationKey === 'ইআরডি',
      );
      expect(rows.map((r) => r.email).sort()).toEqual([
        `kamal2@${GUEST_DOMAIN}`,
        `kamal@${GUEST_DOMAIN}`,
      ]);
    });
  });

  describe('autocomplete', () => {
    beforeAll(async () => {
      const entry = await ds
        .getRepository(GuestContact)
        .findOneBy({ email: `farhana@${GUEST_DOMAIN}` });
      await ds
        .getRepository(GuestContact)
        .update(entry!.id, { phone: '01711000000' });
    });

    it('officers get only id, name, designation and organization', async () => {
      const res = await http()
        .get(`${API}/guest-contacts/suggest`)
        .query({ q: 'ফারহানা' })
        .set(as('org'))
        .expect(200);
      const items = res.body as Array<Record<string, unknown>>;
      expect(items.length).toBeGreaterThan(0);
      for (const item of items)
        expect(Object.keys(item).sort()).toEqual([
          'designation',
          'id',
          'name',
          'organization',
        ]);
      expect(JSON.stringify(res.body)).not.toMatch(/@|01711000000/);
    });

    it('designation and organization fields are searched too; admins also get email and phone', async () => {
      const byOrg = await http()
        .get(`${API}/guest-contacts/suggest`)
        .query({ q: 'পরিকল্পনা', field: 'organization' })
        .set(as('admin'))
        .expect(200);
      expect(byOrg.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            email: `farhana@${GUEST_DOMAIN}`,
            phone: '01711000000',
          }),
        ]),
      );
    });

    it('picking an entry links it: the stored email is used for mail but hidden from officers', async () => {
      const entry = await ds
        .getRepository(GuestContact)
        .findOneBy({ email: `farhana@${GUEST_DOMAIN}` });
      const before = (await mailsTo(`farhana@${GUEST_DOMAIN}`)).length;
      const res = await create('org', [
        { name: 'ফারহানা ইসলাম', guestContactId: entry!.id },
      ]).expect(201);
      const [g] = detail(res).guests;
      expect(g).toMatchObject({
        email: null,
        hasEmail: true,
        guestContactId: entry!.id,
      });
      expect((await mailsTo(`farhana@${GUEST_DOMAIN}`)).length).toBe(
        before + 1,
      );
      // An admin sees the address.
      const asAdmin = await http()
        .get(`${API}/meetings/${detail(res).id}`)
        .set(as('admin'))
        .expect(200);
      expect((asAdmin.body as Detail).guests[0].email).toBe(
        `farhana@${GUEST_DOMAIN}`,
      );
      // An edit that sends the guest back (by id, without the hidden email) keeps the address.
      const edited = await http()
        .patch(`${API}/meetings/${detail(res).id}`)
        .set(as('org'))
        .send({
          guests: [
            { id: g.id, name: 'ফারহানা ইসলাম', guestContactId: entry!.id },
          ],
        })
        .expect(200);
      expect((edited.body as Detail).guests[0]).toMatchObject({
        id: g.id,
        hasEmail: true,
      });
      const row = await ds.getRepository(MeetingGuest).findOneBy({ id: g.id });
      expect(row).toMatchObject({
        email: `farhana@${GUEST_DOMAIN}`,
        emailFromDirectory: true,
      });
    });
  });

  describe('admin: list, edit, merge, delete', () => {
    it('officers get 403 on every admin route', async () => {
      const id = (await contacts())[0].id;
      await http().get(`${API}/guest-contacts`).set(as('org')).expect(403);
      await http()
        .get(`${API}/guest-contacts/${id}`)
        .set(as('org'))
        .expect(403);
      await http()
        .patch(`${API}/guest-contacts/${id}`)
        .set(as('org'))
        .send({ name: 'x' })
        .expect(403);
      await http()
        .post(`${API}/guest-contacts/merge`)
        .set(as('org'))
        .send({ keepId: id, removeId: id })
        .expect(403);
      await http()
        .delete(`${API}/guest-contacts/${id}`)
        .set(as('org'))
        .expect(403);
    });

    it('list shows email and phone and searches', async () => {
      const res = await http()
        .get(`${API}/guest-contacts`)
        .query({ search: 'ফারহানা' })
        .set(as('admin'))
        .expect(200);
      const page = res.body as {
        items: Array<{ email: string | null; phone: string | null }>;
      };
      expect(page.items[0]).toMatchObject({
        email: `farhana@${GUEST_DOMAIN}`,
        phone: '01711000000',
      });
    });

    it('edit: audited; past meetings keep their own copy', async () => {
      const entry = (await ds
        .getRepository(GuestContact)
        .findOneBy({ email: `farhana@${GUEST_DOMAIN}` }))!;
      const pastRows = await ds
        .getRepository(MeetingGuest)
        .findBy({ guestContactId: entry.id });
      const res = await http()
        .patch(`${API}/guest-contacts/${entry.id}`)
        .set(as('admin'))
        .send({
          name: 'ড. ফারহানা ইসলাম (সংশোধিত)',
          designation: 'অতিরিক্ত সচিব',
        })
        .expect(200);
      expect(res.body).toMatchObject({ name: 'ড. ফারহানা ইসলাম (সংশোধিত)' });
      const after = await ds
        .getRepository(MeetingGuest)
        .findBy({ guestContactId: entry.id });
      expect(after.map((r) => [r.id, r.name, r.designation]).sort()).toEqual(
        pastRows.map((r) => [r.id, r.name, r.designation]).sort(),
      );
      const audit = await ds.getRepository(AuditLog).findOneBy({
        action: AuditAction.GUEST_CONTACT_UPDATE,
        entityId: entry.id,
      });
      expect(audit).toBeTruthy();
    });

    it('edit: an email of another entry → 409; an officer address → 400', async () => {
      const entry = (await ds
        .getRepository(GuestContact)
        .findOneBy({ email: `kamal@${GUEST_DOMAIN}` }))!;
      await http()
        .patch(`${API}/guest-contacts/${entry.id}`)
        .set(as('admin'))
        .send({ email: `kamal2@${GUEST_DOMAIN}` })
        .expect(409);
      await http()
        .patch(`${API}/guest-contacts/${entry.id}`)
        .set(as('admin'))
        .send({ email: `org@${DOMAIN}` })
        .expect(400);
    });

    it('merge: links move to the kept entry, uses add up, audited', async () => {
      const [keep, remove] = (await contacts())
        .filter((c) => c.nameKey === 'কামাল হোসেন')
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      const removedLinks = await ds
        .getRepository(MeetingGuest)
        .countBy({ guestContactId: remove.id });
      const keptLinks = await ds
        .getRepository(MeetingGuest)
        .countBy({ guestContactId: keep.id });
      await http()
        .post(`${API}/guest-contacts/merge`)
        .set(as('super'))
        .send({ keepId: keep.id, removeId: remove.id })
        .expect(200);
      expect(
        await ds.getRepository(GuestContact).findOneBy({ id: remove.id }),
      ).toBeNull();
      expect(
        await ds
          .getRepository(MeetingGuest)
          .countBy({ guestContactId: keep.id }),
      ).toBe(removedLinks + keptLinks);
      const kept = await ds
        .getRepository(GuestContact)
        .findOneBy({ id: keep.id });
      expect(kept!.useCount).toBe(keep.useCount + remove.useCount);
      expect(
        await ds.getRepository(AuditLog).countBy({
          action: AuditAction.GUEST_CONTACT_MERGE,
          entityId: keep.id,
        }),
      ).toBe(1);
      await http()
        .post(`${API}/guest-contacts/merge`)
        .set(as('admin'))
        .send({ keepId: keep.id, removeId: keep.id })
        .expect(400);
    });

    it('delete: meetings keep their guest (link cleared), audited', async () => {
      const entry = (await ds
        .getRepository(GuestContact)
        .findOneBy({ nameKey: 'নাম শুধু' }))!;
      const rows = await ds
        .getRepository(MeetingGuest)
        .findBy({ guestContactId: entry.id });
      expect(rows.length).toBeGreaterThan(0);
      await http()
        .delete(`${API}/guest-contacts/${entry.id}`)
        .set(as('admin'))
        .expect(204);
      for (const r of rows) {
        const after = await ds
          .getRepository(MeetingGuest)
          .findOneBy({ id: r.id });
        expect(after).toMatchObject({ name: r.name, guestContactId: null });
      }
      expect(
        await ds.getRepository(AuditLog).countBy({
          action: AuditAction.GUEST_CONTACT_DELETE,
          entityId: entry.id,
        }),
      ).toBe(1);
    });

    it('create audit entries come from meetings', async () => {
      expect(
        await ds
          .getRepository(AuditLog)
          .countBy({ action: AuditAction.GUEST_CONTACT_CREATE }),
      ).toBeGreaterThan(0);
    });
  });
});
