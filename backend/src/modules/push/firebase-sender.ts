import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { LoggerService } from '@nestjs/common';
import { cert, deleteApp, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';

/**
 * v1.26 (SPEC.md §6.5): the ONLY file that talks to firebase-admin. Everything else uses the
 * small `PushSender` interface, so tests replace it without any Firebase code.
 */

/** One push to several phones. FCM `data` values must be strings. */
export interface PushMessage {
  tokens: string[];
  title: string;
  body: string;
  data: Record<string, string>;
}

export interface PushSendResult {
  successCount: number;
  failureCount: number;
  /** Tokens Firebase called unregistered / invalid: the caller deletes them. */
  invalidTokens: string[];
}

export interface PushSender {
  send(message: PushMessage): Promise<PushSendResult>;
  close(): Promise<void>;
}

/** DI token: `PushSender | null` (null = push disabled). */
export const PUSH_SENDER = Symbol('PUSH_SENDER');

/** Android notification channel the app creates (mobile, part B). */
export const ANDROID_CHANNEL_ID = 'meetings';

/** FCM error codes meaning "this token will never work again". */
const DEAD_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

const APP_NAME = 'bbs-push';

interface ServiceAccountFile {
  project_id: string;
  client_email: string;
  private_key: string;
}

/**
 * Reads the service-account JSON. Returns a short reason instead of throwing; the reason never
 * contains any part of the file (a JSON parse error message can quote the content).
 */
export function readServiceAccount(
  file: string,
): { account: ServiceAccountFile } | { problem: string } {
  if (!isAbsolute(file)) return { problem: 'is not an absolute path' };
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    return {
      problem: `cannot be read (${typeof code === 'string' ? code : 'error'})`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { problem: 'is not valid JSON' };
  }
  const p = parsed as Partial<Record<keyof ServiceAccountFile, unknown>>;
  if (
    typeof p !== 'object' ||
    p === null ||
    typeof p.project_id !== 'string' ||
    typeof p.client_email !== 'string' ||
    typeof p.private_key !== 'string'
  ) {
    return { problem: 'is not a Firebase service-account file' };
  }
  return {
    account: {
      project_id: p.project_id,
      client_email: p.client_email,
      private_key: p.private_key,
    },
  };
}

/**
 * Builds the Firebase sender from FIREBASE_SERVICE_ACCOUNT_FILE. Unset or unusable → null and
 * ONE warning line (the path's problem, never the file content); the rest of the app works.
 */
export function createFirebaseSender(
  file: string | undefined,
  logger: Pick<LoggerService, 'log' | 'warn'>,
): PushSender | null {
  if (!file) {
    logger.warn(
      'Push notifications disabled: FIREBASE_SERVICE_ACCOUNT_FILE is not set',
    );
    return null;
  }
  const read = readServiceAccount(file);
  if ('problem' in read) {
    logger.warn(
      `Push notifications disabled: FIREBASE_SERVICE_ACCOUNT_FILE ${read.problem}`,
    );
    return null;
  }
  try {
    const app = initializeApp(
      {
        credential: cert({
          projectId: read.account.project_id,
          clientEmail: read.account.client_email,
          privateKey: read.account.private_key,
        }),
        projectId: read.account.project_id,
      },
      APP_NAME,
    );
    const messaging = getMessaging(app);
    logger.log('Push notifications enabled (Firebase Cloud Messaging)');
    return {
      async send(message: PushMessage): Promise<PushSendResult> {
        const result = await messaging.sendEachForMulticast({
          tokens: message.tokens,
          notification: { title: message.title, body: message.body },
          data: message.data,
          android: {
            priority: 'high',
            notification: { channelId: ANDROID_CHANNEL_ID },
          },
        });
        const invalidTokens = result.responses.flatMap((r, i) =>
          !r.success && r.error && DEAD_TOKEN_CODES.has(r.error.code)
            ? [message.tokens[i]]
            : [],
        );
        return {
          successCount: result.successCount,
          failureCount: result.failureCount,
          invalidTokens,
        };
      },
      close: () => deleteApp(app),
    };
  } catch {
    // cert() / initializeApp() messages may describe the key; say only that it failed.
    logger.warn(
      'Push notifications disabled: FIREBASE_SERVICE_ACCOUNT_FILE could not be used by Firebase',
    );
    return null;
  }
}
