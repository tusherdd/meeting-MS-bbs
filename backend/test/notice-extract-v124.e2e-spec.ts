/**
 * v1.24 part 4 (SPEC.md §6.12): POST /meetings/notice-extract with the reference notice
 * (docs/samples/v1.24/notice-computer-wing). The OCR engine is stubbed with the saved OCR text, so no
 * OCR runs. The wing names are made unique for this file (other e2e files also create a
 * "কম্পিউটার উইং"); the shorter name inside them is ignored by the matcher.
 * Also: PUT /wings/:id/aliases (ADMIN) and an alias used by the matching.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { hashPassword } from '../src/common/utils/password';
import { Designation } from '../src/modules/designations/entities/designation.entity';
import type { NoticeExtractResponseDto } from '../src/modules/notice-extract/dto/notice-extract.dto';
import { OcrEngineService } from '../src/modules/notice-extract/ocr/ocr-engine.service';
import { parseNotice } from '../src/modules/notice-extract/parse/notice-parser';
import { User } from '../src/modules/users/entities/user.entity';
import { UserRole } from '../src/modules/users/enums/user-role.enum';
import { Wing } from '../src/modules/wings/entities/wing.entity';

const API = '/api/v1';
const PASSWORD = 'E2ePass1234';
const DOMAIN = 'e2e-v124-notice.test';
const YA = String.fromCodePoint(0x09af, 0x09bc);
const COMPUTER = 'নমুনা কম্পিউটার উইং';
const FA = 'নমুনা এফএ এন্ড এমআইএস উইং';

const FIXTURE = readFileSync(
  join(__dirname, '../../docs/samples/v1.24/notice-computer-wing.ocr.txt'),
  'utf8',
)
  .split('কম্পিউটার উইং')
  .join(COMPUTER)
  .split('এফএ এন্ড এমআইএস উইং')
  .join(FA);
/** The signed name, read from the fixture (no personal name written in this test). */
const SIGNED = (parseNotice(FIXTURE).signatoryText ?? '').split(', ')[0];

describe('v1.24 notice matching by designation and wing (e2e)', () => {
  let app: INestApplication<App>;
  let ds: DataSource;
  let ocrText = FIXTURE;
  let png: Buffer;
  const tokens = {} as Record<'org' | 'admin', string>;
  const wingIds = {} as Record<'computer' | 'fa' | 'other', string>;
  const http = () => request(app.getHttpServer());
  const as = (who: 'org' | 'admin') => ({
    Authorization: `Bearer ${tokens[who]}`,
  });
  const extract = async () =>
    (
      await http()
        .post(`${API}/meetings/notice-extract`)
        .set(as('org'))
        .attach('file', png, {
          filename: 'notice.png',
          contentType: 'image/png',
        })
        .expect(200)
    ).body as NoticeExtractResponseDto;

  beforeAll(async () => {
    process.env.ANTHROPIC_API_KEY = '';
    png = await sharp({
      create: { width: 400, height: 560, channels: 3, background: '#ffffff' },
    })
      .png()
      .toBuffer();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OcrEngineService)
      .useValue({ recognize: () => Promise.resolve(ocrText) })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    ds = app.get(DataSource);
    expect(ds.options.database).toMatch(/_test$/);

    const wing = async (nameBn: string, nameEn: string) =>
      (await ds.getRepository(Wing).insert({ nameBn, nameEn })).identifiers[0]
        .id as string;
    wingIds.computer = await wing(COMPUTER, 'V124N Computer Wing');
    wingIds.fa = await wing(FA, 'V124N FA Wing');
    wingIds.other = await wing('নমুনা অন্য উইং', 'V124N Other Wing');
    const designation = async (nameBn: string, nameEn: string) =>
      (
        await ds
          .getRepository(Designation)
          .insert({ nameBn, nameEn, priority: 6 })
      ).identifiers[0].id as string;
    const d = {
      dir: await designation('পরিচালক', 'V124N Director'),
      jd: await designation('যুগ্মপরিচালক', 'V124N Joint Director'),
      dd: await designation('উপপরিচালক', 'V124N Deputy Director'),
      sa: await designation('সিস্টেম এনালিস্ট', 'V124N System Analyst'),
      sp: await designation('সিনিয়র প্রোগ্রামার', 'V124N Senior Programmer'),
      pr: await designation('প্রোগ্রামার', 'V124N Programmer'),
      so: await designation(
        'পরিসংখ্যান কর্মকর্তা',
        'V124N Statistical Officer',
      ),
      ca: await designation('কার্টোগ্রাফার', 'V124N Cartographer'),
      ap: await designation('সহকারী প্রোগ্রামার', 'V124N Assistant Programmer'),
      ddo: await designation(`আ${YA}ন ব্য${YA}ন কর্মকর্তা`, 'V124N DDO'),
    };
    const passwordHash = await hashPassword(PASSWORD);
    let i = 0;
    // Every user gets its own number (also those with a given name), so login emails never repeat.
    const user = async (
      designationId: string,
      wingId: string,
      name?: string,
      role = UserRole.OFFICER,
      givenKey?: string,
    ) => {
      i += 1;
      const nameBn = name ?? `নমুনা কর্মকর্তা ${i}`;
      const key = givenKey ?? `u${i}`;
      return ds.getRepository(User).insert({
        loginEmail: `${key}@${DOMAIN}`,
        notificationEmail: `${key}@${DOMAIN}`,
        passwordHash,
        nameBn,
        nameEn: `V124N ${key}`,
        designationId,
        wingId,
        role,
        mustChangePassword: false,
      });
    };
    await user(d.dd, wingIds.other, 'নমুনা আয়োজক', UserRole.OFFICER, 'org');
    await user(d.dd, wingIds.other, 'নমুনা প্রশাসক', UserRole.ADMIN, 'admin');
    await user(d.dir, wingIds.computer, 'নমুনা পরিচালক');
    await user(d.dir, wingIds.other);
    await user(d.dd, wingIds.computer, 'নমুনা উপপরিচালক');
    for (const [des, count] of [
      [d.sa, 2],
      [d.sp, 1],
      [d.pr, 2],
      [d.so, 1],
      [d.ca, 1],
      [d.ap, 1],
    ] as const)
      for (let k = 0; k < count; k++) await user(des, wingIds.computer);
    await user(d.ddo, wingIds.fa, 'নমুনা আয়ন ব্যয়ন');
    await user(d.jd, wingIds.computer, SIGNED);

    for (const who of ['org', 'admin'] as const) {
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

  it('the reference notice: chair, sure line 03, group cards, suggestion, signatory, head count', async () => {
    const res = await extract();
    expect(res.chair).toMatchObject({
      status: 'sure',
      match: { officer: { nameBn: 'নমুনা পরিচালক' } },
    });
    expect(
      res.participants.sure.map((s) => [s.line, s.match.officer.nameBn]),
    ).toContainEqual([3, 'নমুনা উপপরিচালক']);
    expect(
      Object.fromEntries(
        res.participants.groups.map((g) => [g.line, g.members.length]),
      ),
    ).toEqual({ 1: 2, 2: 1, 5: 2, 7: 1, 8: 1, 9: 1 });
    const line10 = res.participants.maybe.find((m) => m.line === 10);
    expect(line10).toMatchObject({ arrangement: true });
    expect(res.participants.sure.some((s) => s.line === 10)).toBe(false);
    expect(res.signatory).toMatchObject({ status: 'sure' });
    expect(res.headCount).toBe(40);
    // The copy section is ignored.
    expect(JSON.stringify(res.participants)).not.toMatch(
      /স্টাফ অফিসার|অফিস কপি/u,
    );
    // v1.24.1: line 06 "প্রকল্প পরিচালক, …" is not the Computer wing director.
    expect(res.participants.unmatched.find((u) => u.line === 6)).toMatchObject({
      reason: 'not-found',
    });
    expect(
      JSON.stringify(
        [...res.participants.sure, ...res.participants.maybe].filter(
          (x) => x.line === 6,
        ),
      ),
    ).toBe('[]');
  });

  it('v1.24.1: line 06 → the officer whose additional charge (note only, needs review) is that project', async () => {
    const [{ id: designationId }] = await ds.query<Array<{ id: string }>>(
      `SELECT "designationId" AS id FROM users WHERE "loginEmail" = $1`,
      [`org@${DOMAIN}`],
    );
    const inserted = await ds.getRepository(User).insert({
      loginEmail: `pd@${DOMAIN}`,
      notificationEmail: `pd@${DOMAIN}`,
      passwordHash: await hashPassword(PASSWORD),
      nameBn: 'নমুনা প্রকল্প পরিচালক',
      nameEn: 'V124N pd',
      designationId,
      wingId: wingIds.other,
      role: UserRole.OFFICER,
      mustChangePassword: false,
    });
    const userId = (inserted.identifiers[0] as { id: string }).id;
    await ds.query(
      `INSERT INTO user_additional_charges ("userId", "designationId", "wingId", note, "needsReview")
       VALUES ($1, NULL, NULL, $2, true)`,
      [userId, 'প্রকল্প পরিচালক, জিআইএস ও জিওকোড প্রকল্প'],
    );
    try {
      const res = await extract();
      expect(
        res.participants.sure.find((s) => s.line === 6)?.match.officer.nameBn,
      ).toBe('নমুনা প্রকল্প পরিচালক');
      // The note is used only for matching, never sent.
      expect(JSON.stringify(res)).not.toContain('জিওকোড প্রকল্প"');
      expect(res.chair).toMatchObject({
        match: { officer: { nameBn: 'নমুনা পরিচালক' } },
      });
    } finally {
      await ds.query(
        `DELETE FROM user_additional_charges WHERE "userId" = $1`,
        [userId],
      );
      await ds.getRepository(User).update(userId, { isActive: false });
    }
  });

  it('PUT /wings/:id/aliases: admin only; a name belongs to one wing', async () => {
    await http()
      .put(`${API}/wings/${wingIds.computer}/aliases`)
      .set(as('org'))
      .send({ aliases: ['নমুনা আইসিটি উইং'] })
      .expect(403);
    const ok = await http()
      .put(`${API}/wings/${wingIds.computer}/aliases`)
      .set(as('admin'))
      .send({ aliases: ['  নমুনা আইসিটি   উইং '] })
      .expect(200);
    expect((ok.body as { aliases: string[] }).aliases).toEqual([
      'নমুনা আইসিটি উইং',
    ]);
    await http()
      .put(`${API}/wings/${wingIds.other}/aliases`)
      .set(as('admin'))
      .send({ aliases: ['নমুনা আইসিটি উইং'] })
      .expect(409);
  });

  it('an alias in the notice is matched like the wing name', async () => {
    ocrText = FIXTURE.split(COMPUTER).join('নমুনা আইসিটি উইং');
    try {
      const res = await extract();
      expect(res.chair).toMatchObject({ status: 'sure' });
      expect(
        res.participants.groups.find((g) => g.line === 1)?.members,
      ).toHaveLength(2);
    } finally {
      ocrText = FIXTURE;
    }
  });
});
