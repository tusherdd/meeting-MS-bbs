import type { NextFunction, Response } from 'express';
import { UserRole } from '../../modules/users/enums/user-role.enum';
import {
  requestIdMiddleware,
  visibleRequestId,
  type RequestWithId,
} from './request-id.middleware';

function run(header?: string) {
  const req = {
    headers: header ? { 'x-request-id': header } : {},
  } as RequestWithId;
  const setHeader = jest.fn();
  const res = { setHeader } as unknown as Response;
  const next = jest.fn() as NextFunction;
  requestIdMiddleware(req, res, next);
  return { req, setHeader, next };
}

describe('requestIdMiddleware', () => {
  it('keeps a valid client id but never echoes it (v1.24)', () => {
    const { req, setHeader, next } = run('abc-12345-XYZ');
    expect(req.requestId).toBe('abc-12345-XYZ');
    expect(setHeader).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });

  it.each([
    'short',
    'evil\ninjected log line',
    'x'.repeat(100),
    '<script>alert(1)</script>',
  ])('replaces an unsafe id (%s) with a UUID', (bad) => {
    expect(run(bad).req.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('creates an id when none is sent', () => {
    expect(run().req.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('visibleRequestId (v1.24)', () => {
  const req = (role?: UserRole) =>
    ({
      requestId: 'req-id-12345678',
      user: role ? { id: 'u1', role, mustChangePassword: false } : undefined,
    }) as RequestWithId;

  it('SUPER_ADMIN sees the id', () => {
    expect(visibleRequestId(req(UserRole.SUPER_ADMIN))).toBe('req-id-12345678');
  });

  it.each([UserRole.ADMIN, UserRole.OFFICER, undefined])(
    '%s never sees it',
    (role) => {
      expect(visibleRequestId(req(role))).toBeUndefined();
    },
  );
});
