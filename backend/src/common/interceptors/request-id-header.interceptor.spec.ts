import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { UserRole } from '../../modules/users/enums/user-role.enum';
import { RequestIdHeaderInterceptor } from './request-id-header.interceptor';

function run(role: UserRole | null) {
  const setHeader = jest.fn();
  const context = {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => ({
        requestId: 'req-id-12345678',
        user: role ? { id: 'u1', role, mustChangePassword: false } : undefined,
      }),
      getResponse: () => ({ setHeader }),
    }),
  } as unknown as ExecutionContext;
  const next: CallHandler = { handle: () => of({ ok: true }) };
  const result = new RequestIdHeaderInterceptor().intercept(context, next);
  return { setHeader, result };
}

describe('RequestIdHeaderInterceptor (v1.24)', () => {
  it('sets X-Request-Id for a SUPER_ADMIN and passes the body through', async () => {
    const { setHeader, result } = run(UserRole.SUPER_ADMIN);
    expect(setHeader).toHaveBeenCalledWith('X-Request-Id', 'req-id-12345678');
    await expect(lastValueFrom(result)).resolves.toEqual({ ok: true });
  });

  it.each([UserRole.ADMIN, UserRole.OFFICER, null])('never for %s', (role) => {
    expect(run(role).setHeader).not.toHaveBeenCalled();
  });
});
