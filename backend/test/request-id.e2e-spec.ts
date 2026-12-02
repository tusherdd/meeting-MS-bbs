/**
 * v1.24 part 1 (SPEC.md §9.15): the request id ("অনুরোধ নম্বর") is sent back — `X-Request-Id`
 * header and the `requestId` field of error bodies — ONLY to a logged-in SUPER_ADMIN.
 * ADMIN, OFFICER and requests without a session (login, forgot password) never receive it.
 * The user-facing messages themselves do not change.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { hashPassword } from '../src/common/utils/password';
import { AUTH_MESSAGES } from '../src/modules/auth/auth.messages';
import { Designation } from '../src/modules/designations/entities/designation.entity';
import { User } from '../src/modules/users/entities/user.entity';
import { UserRole } from '../src/modules/users/enums/user-role.enum';

const API = '/api/v1';
const PASSWORD = 'E2ePass1234';
const DOMAIN = 'e2e-v124-reqid.test';
const MISSING_MEETING = `${API}/meetings/00000000-0000-4000-8000-000000000000`;
const UUID = /^[0-9a-f-]{36}$/;

type Who = 'super' | 'admin' | 'officer';

describe('v1.24 request id only for SUPER_ADMIN (e2e)', () => {
  let app: INestApplication<App>;
  let ds: DataSource;
  const tokens = {} as Record<Who, string>;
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

    const designationId = (
      await ds.getRepository(Designation).insert({
        nameBn: 'অনুরোধ পদবি',
        nameEn: 'V124 Designation',
        priority: 7,
      })
    ).identifiers[0].id as string;
    const passwordHash = await hashPassword(PASSWORD);
    const people: Array<[Who, UserRole, string | null]> = [
      ['super', UserRole.SUPER_ADMIN, null],
      ['admin', UserRole.ADMIN, designationId],
      ['officer', UserRole.OFFICER, designationId],
    ];
    for (const [who, role, desig] of people) {
      await ds.getRepository(User).insert({
        loginEmail: `${who}@${DOMAIN}`,
        notificationEmail: `${who}@${DOMAIN}`,
        passwordHash,
        nameBn: `অনুরোধ ${who}`,
        nameEn: `V124 ${who}`,
        designationId: desig,
        role,
        mustChangePassword: false,
      });
      const res = await http()
        .post(`${API}/auth/login`)
        .send({ loginEmail: `${who}@${DOMAIN}`, password: PASSWORD })
        .expect(200);
      // Login is anonymous: never an id, even for the SUPER_ADMIN's own login call.
      expect(res.headers['x-request-id']).toBeUndefined();
      tokens[who] = (res.body as { accessToken: string }).accessToken;
    }
  });

  afterAll(async () => {
    await app.close();
  });

  describe('SUPER_ADMIN', () => {
    it('a success response carries X-Request-Id', async () => {
      const res = await http()
        .get(`${API}/auth/me`)
        .set(as('super'))
        .expect(200);
      expect(res.headers['x-request-id']).toMatch(UUID);
    });

    it('an error carries requestId in the body, equal to the header', async () => {
      const res = await http().get(MISSING_MEETING).set(as('super'));
      expect(res.status).toBeGreaterThanOrEqual(400);
      const body = res.body as { requestId?: string; message: string };
      expect(body.requestId).toMatch(UUID);
      expect(res.headers['x-request-id']).toBe(body.requestId);
    });

    it('a valid client X-Request-Id is kept (matches the server log)', async () => {
      const res = await http()
        .get(MISSING_MEETING)
        .set(as('super'))
        .set('X-Request-Id', 'client-req-v124-1');
      expect(res.headers['x-request-id']).toBe('client-req-v124-1');
      expect((res.body as { requestId: string }).requestId).toBe(
        'client-req-v124-1',
      );
    });
  });

  describe.each(['admin', 'officer'] as const)('%s', (who) => {
    it('a success response has no X-Request-Id', async () => {
      const res = await http().get(`${API}/auth/me`).set(as(who)).expect(200);
      expect(res.headers['x-request-id']).toBeUndefined();
    });

    it('an error has no requestId (body or header); the message is unchanged', async () => {
      const mine = await http()
        .get(MISSING_MEETING)
        .set(as(who))
        .set('X-Request-Id', 'client-req-v124-2');
      const sa = await http().get(MISSING_MEETING).set(as('super'));
      expect(mine.status).toBe(sa.status);
      expect(mine.headers['x-request-id']).toBeUndefined();
      expect(mine.body).not.toHaveProperty('requestId');
      const { requestId: _id, ...saRest } = sa.body as Record<string, unknown>;
      void _id;
      expect(mine.body).toEqual(saRest);
    });
  });

  describe('anonymous', () => {
    it('wrong login: the exact same message, no id anywhere', async () => {
      const res = await http()
        .post(`${API}/auth/login`)
        .send({ loginEmail: `nobody@${DOMAIN}`, password: 'Wrong12345' })
        .expect(401);
      expect((res.body as { message: string }).message).toBe(
        AUTH_MESSAGES.invalidCredentials,
      );
      expect(res.body).not.toHaveProperty('requestId');
      expect(res.headers['x-request-id']).toBeUndefined();
    });

    it('forgot password (success and validation error): no id', async () => {
      const ok = await http()
        .post(`${API}/auth/forgot-password`)
        .send({ loginEmail: `nobody@${DOMAIN}` });
      expect(ok.headers['x-request-id']).toBeUndefined();
      const bad = await http()
        .post(`${API}/auth/forgot-password`)
        .send({ loginEmail: 'not-an-email' })
        .expect(400);
      expect(bad.body).not.toHaveProperty('requestId');
      expect(bad.headers['x-request-id']).toBeUndefined();
    });

    it('a protected route without a session (401): no id', async () => {
      const res = await http().get(`${API}/auth/me`).expect(401);
      expect(res.body).not.toHaveProperty('requestId');
      expect(res.headers['x-request-id']).toBeUndefined();
    });
  });
});
