import { checkPasswordStrength } from '../common/utils/password';
import * as Joi from 'joi';
import {
  exampleValues,
  isPlaceholder,
  PRODUCTION_SECRETS,
} from './env-placeholders';

/**
 * Typed shape of the validated environment (SPEC.md §10).
 * Use with `ConfigService<EnvVars, true>` and `config.get('KEY', { infer: true })`.
 */
export interface EnvVars {
  NODE_ENV: 'development' | 'production' | 'test';
  PORT: number;
  APP_URL: string;
  FRONTEND_URL: string;
  /** Parsed from a comma-separated list into exact origins. */
  CORS_ORIGINS: string[];
  TZ: string;

  DB_HOST: string;
  DB_PORT: number;
  DB_USER: string;
  DB_PASSWORD: string;
  DB_NAME: string;
  /** e2e tests only (.env.test): must differ from DB_NAME. */
  DB_NAME_TEST?: string;
  /** Max connections in the pg pool (default 10 in production, 5 otherwise). */
  DB_POOL_MAX: number;
  /** How long to wait for a free / new connection before failing (ms). */
  DB_CONNECTION_TIMEOUT_MS: number;
  /** An idle pooled connection is closed after this long (ms). */
  DB_IDLE_TIMEOUT_MS: number;

  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  JWT_ACCESS_TTL: string;
  JWT_REFRESH_TTL: string;

  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_SECURE: boolean;
  SMTP_USER: string;
  SMTP_PASSWORD: string;
  MAIL_FROM: string;
  MAIL_DRY_RUN: boolean;

  UPLOAD_DIR: string;
  /** v1.11: meeting decision files; never served statically (SPEC.md §6.9). */
  DECISION_UPLOAD_DIR: string;
  MAX_UPLOAD_MB: number;
  SWAGGER_ENABLED: boolean;
  /** Cron jobs (mail worker, cleanups). false in e2e tests. */
  SCHEDULER_ENABLED: boolean;
  /** Test-only hooks for Playwright (never in production, SPEC.md §13.14). */
  E2E_TEST_HOOKS: boolean;
  /** Basic auth for Swagger UI (required in production when SWAGGER_ENABLED). */
  SWAGGER_USER: string;
  SWAGGER_PASSWORD: string;
  /** Express 'trust proxy' (false | true | hop count | 'loopback' …), e.g. 1 behind nginx. */
  TRUST_PROXY: boolean | number | string;
  /** Rate limit per minute per client IP for requests without a valid session (auth routes are stricter). */
  THROTTLE_LIMIT: number;
  /** Rate limit per minute per logged-in user (SPEC.md §9.7). */
  THROTTLE_USER_LIMIT: number;

  SEED_SUPER_ADMIN_EMAIL: string;
  SEED_SUPER_ADMIN_PASSWORD: string;
  /**
   * The one default password of every officer account (owner decision 2026-11-09, SPEC.md §6.2).
   * Never logged, printed or returned; allowed in production.
   */
  DEFAULT_OFFICER_PASSWORD: string;

  /**
   * v1.21 part 2 (SPEC.md §6.13): Anthropic API key for the AI notice extractor. Optional; empty =
   * the AI option is unavailable. Secret: only in .env, never logged, printed or returned.
   */
  ANTHROPIC_API_KEY: string;
  /** Model of the AI notice extractor. */
  NOTICE_AI_MODEL: string;
  /** One AI request may take at most this long (ms); then the local OCR is used. */
  NOTICE_AI_TIMEOUT_MS: number;

  /**
   * v1.25 part 2 (SPEC.md §15): the published Android app. All optional; without
   * ANDROID_APP_VERSION_CODE (or without the APK file) the app endpoints answer 404.
   */
  ANDROID_APP_VERSION_CODE?: number;
  /** Shown to users, e.g. 1.0.1 (default: the version code). */
  ANDROID_APP_VERSION_NAME?: string;
  /** Builds below this must update (default 0 = no forced update). */
  ANDROID_APP_MIN_VERSION_CODE: number;
  /** Short release notes shown in the update dialog. */
  ANDROID_APP_NOTES: string;
  /** Folder holding bbs-meeting.apk (Windows default F:\bbs\app-downloads). */
  APP_DOWNLOADS_DIR: string;

  /**
   * v1.26 (SPEC.md §6.5): absolute path of the Firebase service-account JSON for push
   * notifications. Optional: unset or unreadable = push disabled (one startup warning), the rest
   * of the app works. Secret file: its content is never logged.
   */
  FIREBASE_SERVICE_ACCOUNT_FILE?: string;
}

const MIN_SECRET_LENGTH = 32;
/** v1.25: Android versionName, e.g. 1.0.1 or 1.2.0-beta (no spaces, no quotes). */
const VERSION_NAME_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$/;
/** v1.25: default APK folder: the first deployment is on Windows (F:\bbs\app-downloads). */
const DEFAULT_APP_DOWNLOADS_DIR =
  process.platform === 'win32'
    ? 'F:\\bbs\\app-downloads'
    : './storage/app-downloads';
/** Durations such as 15m, 7d, 3600s, 12h. */
const TTL_PATTERN = /^\d+[smhd]$/;

const urlSchema = Joi.string().uri({ scheme: ['http', 'https'] });

/**
 * Comma-separated list of origins → string[].
 * Each entry must be an exact origin (scheme://host[:port], no path or trailing slash),
 * because that is what browsers send in the Origin header.
 */
const corsOriginsSchema = Joi.string()
  .required()
  .custom((value: string, helpers) => {
    const origins = value
      .split(',')
      .map((o) => o.trim())
      .filter((o) => o.length > 0);
    if (origins.length === 0) {
      return helpers.message({
        custom: 'CORS_ORIGINS must list at least one origin',
      });
    }
    for (const origin of origins) {
      let parsed: URL;
      try {
        parsed = new URL(origin);
      } catch {
        return helpers.message({
          custom: `CORS_ORIGINS entry "${origin}" is not a valid URL`,
        });
      }
      if (
        !['http:', 'https:'].includes(parsed.protocol) ||
        parsed.origin !== origin
      ) {
        return helpers.message({
          custom: `CORS_ORIGINS entry "${origin}" must be an exact origin like https://meeting.bbs.gov.bd`,
        });
      }
    }
    return origins;
  });

const envSchema = Joi.object<EnvVars>({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().port().default(4000),
  APP_URL: urlSchema.required(),
  FRONTEND_URL: urlSchema.required(),
  CORS_ORIGINS: corsOriginsSchema,
  TZ: Joi.string().default('Asia/Dhaka'),

  DB_HOST: Joi.string().required(),
  DB_PORT: Joi.number().port().default(5432),
  DB_USER: Joi.string().required(),
  DB_PASSWORD: Joi.string().required(),
  DB_NAME: Joi.string().required(),
  DB_NAME_TEST: Joi.string().optional().invalid(Joi.ref('DB_NAME')).messages({
    'any.invalid': '"DB_NAME_TEST" must be different from DB_NAME',
  }),
  // Small pool in development (saves memory on a laptop), 10 (the pg default) in production.
  DB_POOL_MAX: Joi.number()
    .integer()
    .min(1)
    .max(100)
    .default((env: { NODE_ENV?: string }) =>
      env.NODE_ENV === 'production' ? 10 : 5,
    ),
  // 10 s: long enough for a busy machine, short enough that a dead DB fails fast.
  DB_CONNECTION_TIMEOUT_MS: Joi.number()
    .integer()
    .min(1000)
    .max(60_000)
    .default(10_000),
  DB_IDLE_TIMEOUT_MS: Joi.number()
    .integer()
    .min(1000)
    .max(600_000)
    .default(30_000),

  JWT_ACCESS_SECRET: Joi.string().min(MIN_SECRET_LENGTH).required(),
  // Must differ from the access secret, otherwise an access token could be replayed as a refresh token.
  JWT_REFRESH_SECRET: Joi.string()
    .min(MIN_SECRET_LENGTH)
    .required()
    .invalid(Joi.ref('JWT_ACCESS_SECRET'))
    .messages({
      'any.invalid':
        '"JWT_REFRESH_SECRET" must be different from JWT_ACCESS_SECRET',
    }),
  JWT_ACCESS_TTL: Joi.string().pattern(TTL_PATTERN).default('15m'),
  JWT_REFRESH_TTL: Joi.string().pattern(TTL_PATTERN).default('7d'),

  SMTP_HOST: Joi.string().required(),
  SMTP_PORT: Joi.number().port().default(587),
  SMTP_SECURE: Joi.boolean().default(false),
  SMTP_USER: Joi.string().allow('').default(''),
  SMTP_PASSWORD: Joi.string().allow('').default(''),
  MAIL_FROM: Joi.string().required(),
  MAIL_DRY_RUN: Joi.boolean().default(true),

  UPLOAD_DIR: Joi.string().default('./uploads'),
  DECISION_UPLOAD_DIR: Joi.string().default('./storage/uploads'),
  // v1.22.1: at most 5 MB like every other upload (the proxies allow 6 MB per request).
  MAX_UPLOAD_MB: Joi.number().positive().max(5).default(2),
  // Off unless explicitly enabled (SPEC.md §9.14).
  SWAGGER_ENABLED: Joi.boolean().default(false),
  SCHEDULER_ENABLED: Joi.boolean().default(true),
  // v1.6: POST /test-hooks/reset-throttle for Playwright; refused in production below.
  E2E_TEST_HOOKS: Joi.boolean().default(false),
  SWAGGER_USER: Joi.string().allow('').default(''),
  SWAGGER_PASSWORD: Joi.string().allow('').default(''),
  TRUST_PROXY: Joi.alternatives()
    .try(
      Joi.boolean(),
      Joi.number().integer().min(0).max(10),
      Joi.string().valid('loopback', 'linklocal', 'uniquelocal'),
    )
    .default(false),
  THROTTLE_LIMIT: Joi.number().integer().min(10).max(10_000).default(100),
  THROTTLE_USER_LIMIT: Joi.number().integer().min(10).max(10_000).default(300),

  SEED_SUPER_ADMIN_EMAIL: Joi.string()
    .email({ tlds: false })
    .default('admin@bbs.gov.bd'),
  // Only needed when running seeds (checked by the seed script, not at API startup).
  SEED_SUPER_ADMIN_PASSWORD: Joi.string().allow('').default(''),
  // Owner decision 2026-11-09: one default password for officers (also in production).
  // The messages never contain the value.
  DEFAULT_OFFICER_PASSWORD: Joi.string()
    .required()
    .custom((value: string, helpers) =>
      checkPasswordStrength(value).length > 0
        ? helpers.error('password.weak')
        : value,
    )
    .messages({
      'any.required': '"DEFAULT_OFFICER_PASSWORD" is required',
      'string.empty': '"DEFAULT_OFFICER_PASSWORD" is required',
      'password.weak':
        '"DEFAULT_OFFICER_PASSWORD" does not meet the password rule (at least 8 characters with letters and digits)',
    }),

  // v1.21 part 2: AI notice extractor (optional). The messages never contain the key.
  ANTHROPIC_API_KEY: Joi.string().allow('').trim().default(''),
  NOTICE_AI_MODEL: Joi.string()
    .pattern(/^[a-z0-9][a-z0-9.-]{2,99}$/)
    .default('claude-haiku-5-5'),
  NOTICE_AI_TIMEOUT_MS: Joi.number()
    .integer()
    .min(5_000)
    .max(120_000)
    .default(30_000),

  // v1.25 part 2: the published Android app (all optional; empty values count as unset).
  ANDROID_APP_VERSION_CODE: Joi.number()
    .integer()
    .min(1)
    .max(2_100_000_000)
    .empty('')
    .optional(),
  ANDROID_APP_VERSION_NAME: Joi.string()
    .trim()
    .pattern(VERSION_NAME_PATTERN)
    .empty('')
    .optional()
    .messages({
      'string.pattern.base':
        '"ANDROID_APP_VERSION_NAME" must look like 1.0.1 (letters, digits, . + -; at most 40 characters)',
    }),
  ANDROID_APP_MIN_VERSION_CODE: Joi.number()
    .integer()
    .min(0)
    .empty('')
    .default(0)
    .when('ANDROID_APP_VERSION_CODE', {
      is: Joi.exist(),
      then: Joi.number().max(Joi.ref('ANDROID_APP_VERSION_CODE')),
    })
    .messages({
      'number.max':
        '"ANDROID_APP_MIN_VERSION_CODE" must not be greater than ANDROID_APP_VERSION_CODE',
    }),
  ANDROID_APP_NOTES: Joi.string().trim().max(1000).allow('').default(''),
  APP_DOWNLOADS_DIR: Joi.string()
    .trim()
    .empty('')
    .default(DEFAULT_APP_DOWNLOADS_DIR),

  // v1.26: push notifications (optional; checked at startup by PushModule, never fatal).
  FIREBASE_SERVICE_ACCOUNT_FILE: Joi.string().trim().empty('').optional(),
});

/**
 * Validates raw environment values. Throws (and so stops the app / CLI) on any problem,
 * listing every error at once. Unknown variables (PATH, HOME, ...) are ignored.
 */
export function validateEnv(raw: Record<string, unknown>): EnvVars {
  const result = envSchema.validate(raw, {
    abortEarly: false,
    allowUnknown: true,
    convert: true,
  });
  if (result.error) {
    const details = result.error.details
      .map((d) => `  - ${d.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  // Narrowed by the check above: `value` is the validated, converted EnvVars.
  const env = result.value;
  const problems = productionProblems(env, raw);
  if (problems.length > 0) {
    throw new Error(
      `Unsafe production configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`,
    );
  }
  return env;
}

/**
 * Extra checks when NODE_ENV=production (step 10): the app refuses to start with settings
 * that are fine for development but dangerous on a real server.
 */
export function productionProblems(
  env: EnvVars,
  raw: Record<string, unknown>,
): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const problems: string[] = [];
  if (
    env.SWAGGER_ENABLED &&
    (!env.SWAGGER_USER || env.SWAGGER_PASSWORD.length < 12)
  ) {
    problems.push(
      'SWAGGER_ENABLED=true needs SWAGGER_USER and a SWAGGER_PASSWORD of at least 12 characters',
    );
  }
  if (env.E2E_TEST_HOOKS) {
    problems.push('E2E_TEST_HOOKS must not be true in production');
  }
  if (raw.MAIL_DRY_RUN === undefined || raw.MAIL_DRY_RUN === '') {
    problems.push('MAIL_DRY_RUN must be set explicitly (true or false)');
  }
  const local = env.CORS_ORIGINS.filter((o) =>
    /localhost|127\.0\.0\.1|\[::1\]/i.test(o),
  );
  if (local.length > 0)
    problems.push(
      `CORS_ORIGINS must not contain localhost (${local.join(', ')})`,
    );
  // Auth cookies are `secure` in production: they only work over HTTPS.
  for (const key of ['APP_URL', 'FRONTEND_URL'] as const) {
    if (!env[key].startsWith('https://'))
      problems.push(`${key} must use https:// (secure cookies)`);
  }
  // v1.22.1: a mail redirect (all mail to one test address) must never reach a real server.
  // The app has no such feature; the check guards against a copied test configuration.
  const redirect = raw.MAIL_REDIRECT_TO;
  if (typeof redirect === 'string' && redirect.trim() !== '') {
    problems.push('MAIL_REDIRECT_TO must be empty in production');
  }
  // v1.22.1: real mail needs the SMTP password when an SMTP user is set.
  if (!env.MAIL_DRY_RUN && env.SMTP_USER && !env.SMTP_PASSWORD) {
    problems.push(
      'SMTP_PASSWORD is required when SMTP_USER is set and MAIL_DRY_RUN=false',
    );
  }
  // v1.22.1: no secret may keep a value of an example file (names only, never the value).
  const examples = exampleValues();
  for (const key of PRODUCTION_SECRETS) {
    const value = env[key];
    if (typeof value === 'string' && isPlaceholder(key, value, examples)) {
      problems.push(
        `${key} is still a placeholder from an example file: generate a new value`,
      );
    }
  }
  return problems;
}
