import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { UserRole } from '../../modules/users/enums/user-role.enum';
import type { AuthUser } from '../types/auth-user';

export const REQUEST_ID_HEADER = 'X-Request-Id';
/** A client-supplied id is accepted only if it looks harmless (no log injection). */
const VALID_ID = /^[A-Za-z0-9._-]{8,64}$/;

export type RequestWithId = Request & { requestId?: string; user?: AuthUser };

/**
 * Gives every request an id (client X-Request-Id if valid, else a new UUID). The access log
 * always writes it. v1.24: it is NOT sent back here; only a SUPER_ADMIN gets it (header via
 * RequestIdHeaderInterceptor, header + error body via AllExceptionsFilter), see visibleRequestId().
 */
export function requestIdMiddleware(
  req: RequestWithId,
  res: Response,
  next: NextFunction,
): void {
  const incoming = req.headers['x-request-id'];
  const id =
    typeof incoming === 'string' && VALID_ID.test(incoming)
      ? incoming
      : randomUUID();
  req.requestId = id;
  void res;
  next();
}

/**
 * v1.24 (SPEC.md §9.15): the request id a response may show. Only when the logged-in user is
 * SUPER_ADMIN (`req.user`, set by JwtAuthGuard fresh from the DB); everyone else — officers,
 * admins and requests without a session (login, forgot password) — never receives it. Errors
 * raised before JwtAuthGuard (rate limit, CSRF origin, unknown route) have no `req.user` and so
 * carry no id either.
 */
export function visibleRequestId(req: RequestWithId): string | undefined {
  return req.user?.role === UserRole.SUPER_ADMIN ? req.requestId : undefined;
}

/**
 * One access-log line per request: method, path WITHOUT the query string (it may hold
 * tokens), status, duration, request id. Request and response BODIES are never logged.
 */
export function accessLogMiddleware(logger = new Logger('HTTP')) {
  return (req: RequestWithId, res: Response, next: NextFunction): void => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      const path = (req.originalUrl ?? req.url).split('?')[0];
      logger.log(
        `${req.method} ${path} ${res.statusCode} ${ms.toFixed(0)}ms [${req.requestId ?? '-'}]`,
      );
    });
    next();
  };
}
