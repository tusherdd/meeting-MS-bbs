import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import {
  REQUEST_ID_HEADER,
  visibleRequestId,
  type RequestWithId,
} from '../middleware/request-id.middleware';

/**
 * v1.24 (SPEC.md §9.15): sets `X-Request-Id` on a response only for a SUPER_ADMIN. Interceptors
 * run after the guards, so `req.user` is known here. The header is set before the handler runs,
 * so file downloads and streamed responses get it too. Error responses: AllExceptionsFilter.
 */
@Injectable()
export class RequestIdHeaderInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() === 'http') {
      const http = context.switchToHttp();
      const id = visibleRequestId(http.getRequest<RequestWithId>());
      if (id) http.getResponse<Response>().setHeader(REQUEST_ID_HEADER, id);
    }
    return next.handle();
  }
}
