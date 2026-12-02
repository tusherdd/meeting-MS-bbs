import {
  ArgumentsHost,
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QueryFailedError } from 'typeorm';
import { EnvVars } from '../../config/env.validation';
import { AUTH_MESSAGES } from '../../modules/auth/auth.messages';
import { UserRole } from '../../modules/users/enums/user-role.enum';
import {
  AllExceptionsFilter,
  GENERIC_SERVER_ERROR_MESSAGE,
  toErrorBody,
} from './all-exceptions.filter';

describe('toErrorBody', () => {
  const sqlError = new QueryFailedError(
    'SELECT * FROM users WHERE id = $1',
    ['x'],
    new Error('relation "users" does not exist'),
  );

  it('keeps validation messages (array) for 400', () => {
    const ex = new BadRequestException(['title should not be empty']);
    expect(toErrorBody(ex, true)).toEqual({
      statusCode: 400,
      message: ['title should not be empty'],
      error: 'Bad Request',
    });
  });

  it('keeps a Bangla client error message', () => {
    expect(
      toErrorBody(new NotFoundException('সভা পাওয়া যায়নি'), true),
    ).toEqual({
      statusCode: 404,
      message: 'সভা পাওয়া যায়নি',
      error: 'Not Found',
    });
  });

  it('keeps an object message payload such as a conflict list', () => {
    const body = toErrorBody(new ConflictException('সময় কনফ্লিক্ট আছে'), true);
    expect(body).toEqual({
      statusCode: 409,
      message: 'সময় কনফ্লিক্ট আছে',
      error: 'Conflict',
    });
  });

  it('hides SQL errors in production', () => {
    const body = toErrorBody(sqlError, true);
    expect(body).toEqual({
      statusCode: 500,
      message: GENERIC_SERVER_ERROR_MESSAGE,
      error: 'Internal Server Error',
    });
    expect(JSON.stringify(body)).not.toMatch(/SELECT|relation|users/);
  });

  it('hides the message of an explicit 5xx HttpException in production', () => {
    const body = toErrorBody(
      new InternalServerErrorException('db password wrong'),
      true,
    );
    expect(body.message).toBe(GENERIC_SERVER_ERROR_MESSAGE);
  });

  it('shows the real message in development but never a stack', () => {
    const err = new Error('boom');
    const body = toErrorBody(err, false);
    expect(body).toEqual({
      statusCode: 500,
      message: 'boom',
      error: 'Internal Server Error',
    });
    expect(JSON.stringify(body)).not.toContain('at ');
  });

  it('passes through exposed client errors from middleware (e.g. bad JSON)', () => {
    const parseError = Object.assign(
      new SyntaxError('Unexpected token } in JSON'),
      {
        status: 400,
        expose: true,
      },
    );
    expect(toErrorBody(parseError, true)).toEqual({
      statusCode: 400,
      message: 'Unexpected token } in JSON',
      error: 'Bad Request',
    });
  });

  it('handles non-Error throwables', () => {
    expect(toErrorBody('weird', true).statusCode).toBe(500);
    expect(toErrorBody(undefined, false).message).toBe(
      GENERIC_SERVER_ERROR_MESSAGE,
    );
  });

  it('keeps structured details of a 4xx (e.g. meeting 409 blocking list)', () => {
    const ex = new ConflictException({
      message: 'কনকারেন্ট সভা',
      blocking: [{ meetingId: 'm1' }],
    });
    expect(toErrorBody(ex, true)).toEqual({
      statusCode: 409,
      message: 'কনকারেন্ট সভা',
      error: 'Conflict',
      blocking: [{ meetingId: 'm1' }],
    });
  });

  it('never adds details to a 5xx', () => {
    const ex = new InternalServerErrorException({
      message: 'x',
      sql: 'SELECT secret',
    });
    expect(toErrorBody(ex, false)).not.toHaveProperty('sql');
  });
});

describe('AllExceptionsFilter: request id only for SUPER_ADMIN (v1.24)', () => {
  const ID = 'req-id-12345678';
  const filter = (production = true) =>
    new AllExceptionsFilter({
      get: () => (production ? 'production' : 'development'),
    } as unknown as ConfigService<EnvVars, true>);

  function run(
    exception: unknown,
    role: UserRole | null,
    production = true,
  ): {
    status: number;
    body: Record<string, unknown>;
    headers: Map<string, string>;
  } {
    const headers = new Map<string, string>([['X-Request-Id', 'stale']]);
    const out = { status: 0, body: {} as Record<string, unknown>, headers };
    const response = {
      setHeader: (k: string, v: string) => headers.set(k, v),
      removeHeader: (k: string) => headers.delete(k),
      status: (s: number) => {
        out.status = s;
        return response;
      },
      json: (b: Record<string, unknown>) => {
        out.body = b;
        return response;
      },
    };
    const request = {
      method: 'POST',
      url: '/api/v1/x',
      headers: {},
      requestId: ID,
      user: role ? { id: 'u1', role, mustChangePassword: false } : undefined,
    };
    const host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request,
      }),
    } as unknown as ArgumentsHost;
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    filter(production).catch(exception, host);
    return out;
  }

  it('SUPER_ADMIN: body field and header', () => {
    const out = run(
      new NotFoundException('সভা পাওয়া যায়নি'),
      UserRole.SUPER_ADMIN,
    );
    expect(out.body.requestId).toBe(ID);
    expect(out.headers.get('X-Request-Id')).toBe(ID);
    expect(out.body.message).toBe('সভা পাওয়া যায়নি');
  });

  it.each([
    ['ADMIN', UserRole.ADMIN],
    ['OFFICER', UserRole.OFFICER],
    ['anonymous', null],
  ])('%s: no id in the body or the header', (_label, role) => {
    const out = run(new NotFoundException('সভা পাওয়া যায়নি'), role);
    expect(out.body).not.toHaveProperty('requestId');
    expect(out.headers.has('X-Request-Id')).toBe(false);
    expect(out.body.message).toBe('সভা পাওয়া যায়নি');
  });

  it('anonymous login error: the message stays exactly as it is, without an id', () => {
    const out = run(
      new UnauthorizedException(AUTH_MESSAGES.invalidCredentials),
      null,
    );
    expect(out.status).toBe(401);
    expect(out.body.message).toBe(AUTH_MESSAGES.invalidCredentials);
    expect(JSON.stringify(out)).not.toContain(ID);
  });

  it('500: generic message; id only for SUPER_ADMIN', () => {
    const admin = run(new Error('boom: SELECT secret'), UserRole.ADMIN);
    expect(admin.status).toBe(500);
    expect(admin.body.message).toBe(GENERIC_SERVER_ERROR_MESSAGE);
    expect(admin.body).not.toHaveProperty('requestId');
    const sa = run(new Error('boom: SELECT secret'), UserRole.SUPER_ADMIN);
    expect(sa.body.message).toBe(GENERIC_SERVER_ERROR_MESSAGE);
    expect(sa.body.requestId).toBe(ID);
  });
});
