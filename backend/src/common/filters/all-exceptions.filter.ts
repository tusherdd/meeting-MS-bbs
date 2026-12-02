import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { STATUS_CODES } from 'node:http';
import type { Request, Response } from 'express';
import { EnvVars } from '../../config/env.validation';
import {
  REQUEST_ID_HEADER,
  visibleRequestId,
  type RequestWithId,
} from '../middleware/request-id.middleware';
import {
  requestLanguage,
  translateMessage,
  type ApiLanguage,
} from '../i18n/translate';

/** Every error response from the API has exactly this shape. */
interface ErrorResponseBody {
  statusCode: number;
  message: string | string[];
  error: string;
  /**
   * Extra details a 4xx HttpException deliberately provides, e.g. `blocking` of a meeting
   * 409 (step 8). Never added for 5xx.
   */
  [detail: string]: unknown;
}

/**
 * v1.6 (SPEC.md §13.14): the message in the request's language (Accept-Language, Bangla by
 * default) plus a stable `code` from the message catalog. A list of validation messages gets
 * `codes` (same order) and `code` = the first one. Text outside the catalog keeps its wording
 * and gets the generic code `HTTP_<status>`.
 */
export function localizeErrorBody(
  body: ErrorResponseBody,
  lang: ApiLanguage,
): ErrorResponseBody & { code: string; codes?: string[] } {
  const fallback = `HTTP_${body.statusCode}`;
  if (Array.isArray(body.message)) {
    const items = body.message.map((m) => translateMessage(String(m), lang));
    const codes = items.map((i) => i.code ?? fallback);
    return {
      ...body,
      message: items.map((i) => i.message),
      code: codes[0] ?? fallback,
      codes,
    };
  }
  const one = translateMessage(body.message, lang);
  return { ...body, message: one.message, code: one.code ?? fallback };
}

export const GENERIC_SERVER_ERROR_MESSAGE =
  'সার্ভারে একটি অপ্রত্যাশিত ত্রুটি হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।';

function statusText(status: number): string {
  return STATUS_CODES[status] ?? 'Error';
}

/**
 * Errors raised by Express middleware (e.g. body-parser: malformed JSON, payload too large)
 * are http-errors objects with `status` and `expose`. Only client errors marked `expose` are
 * safe to show as-is.
 */
function asExposedClientError(
  exception: unknown,
): { status: number; message: string } | null {
  if (typeof exception !== 'object' || exception === null) return null;
  const candidate = exception as {
    status?: unknown;
    expose?: unknown;
    message?: unknown;
  };
  if (
    candidate.expose === true &&
    typeof candidate.status === 'number' &&
    candidate.status >= 400 &&
    candidate.status < 500
  ) {
    return {
      status: candidate.status,
      message:
        typeof candidate.message === 'string'
          ? candidate.message
          : statusText(candidate.status),
    };
  }
  return null;
}

/**
 * Pure mapping from any thrown value to the public error body.
 * In production, server errors (5xx) never reveal their real message (which may hold SQL,
 * file paths or stack details).
 */
export function toErrorBody(
  exception: unknown,
  isProduction: boolean,
): ErrorResponseBody {
  if (exception instanceof HttpException) {
    const statusCode = exception.getStatus();
    const response = exception.getResponse();
    let message: string | string[] = exception.message;
    let error = statusText(statusCode);
    let details: Record<string, unknown> = {};

    if (typeof response === 'string') {
      message = response;
    } else if (typeof response === 'object' && response !== null) {
      const {
        message: m,
        error: e,
        statusCode: _s,
        ...rest
      } = response as Record<string, unknown>;
      void _s;
      if (typeof m === 'string' || Array.isArray(m))
        message = m as string | string[];
      if (typeof e === 'string') error = e;
      // Client errors may carry structured details the API chose to send (never for 5xx).
      if (statusCode < 500) details = rest;
    }

    if (isProduction && statusCode >= 500) {
      message = GENERIC_SERVER_ERROR_MESSAGE;
      error = statusText(statusCode);
    }
    return { ...details, statusCode, message, error };
  }

  const clientError = asExposedClientError(exception);
  if (clientError) {
    return {
      statusCode: clientError.status,
      message: clientError.message,
      error: statusText(clientError.status),
    };
  }

  const statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
  const devMessage =
    exception instanceof Error && exception.message
      ? exception.message
      : GENERIC_SERVER_ERROR_MESSAGE;
  return {
    statusCode,
    message: isProduction ? GENERIC_SERVER_ERROR_MESSAGE : devMessage,
    error: statusText(statusCode),
  };
}

@Catch()
@Injectable()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);
  private readonly isProduction: boolean;

  constructor(config: ConfigService<EnvVars, true>) {
    this.isProduction =
      config.get('NODE_ENV', { infer: true }) === 'production';
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    // v1.24: only a SUPER_ADMIN sees the id (body + header); the access log keeps it for all.
    const requestId = visibleRequestId(request as RequestWithId);
    const body = {
      ...localizeErrorBody(
        toErrorBody(exception, this.isProduction),
        requestLanguage(request.headers),
      ),
      ...(requestId ? { requestId } : {}),
    };

    if (body.statusCode >= 500) {
      // Log method + path only: never the query string (may hold tokens) or the body (may hold passwords).
      const path = (request.originalUrl ?? request.url ?? '').split('?')[0];
      const stack =
        exception instanceof Error ? exception.stack : String(exception);
      this.logger.error(
        `${request.method} ${path} -> ${body.statusCode}`,
        stack,
      );
    }

    if (requestId) response.setHeader(REQUEST_ID_HEADER, requestId);
    else response.removeHeader(REQUEST_ID_HEADER);
    response.status(body.statusCode).json(body);
  }
}
