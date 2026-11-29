import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { exampleValues, isPlaceholder, parseExample } from './env-placeholders';
import { validateEnv } from './env.validation';

/** v1.22.1: the backend refuses to start in production with unsafe settings (names only, never values). */
const prod = (): Record<string, string> => ({
  NODE_ENV: 'production',
  APP_URL: 'https://api.meeting.bbs.gov.bd',
  FRONTEND_URL: 'https://meeting.bbs.gov.bd',
  CORS_ORIGINS: 'https://meeting.bbs.gov.bd',
  DB_HOST: '127.0.0.1',
  DB_USER: 'bbs_meeting',
  DB_PASSWORD: 'Db-' + 'q'.repeat(40),
  DB_NAME: 'bbs_meeting',
  JWT_ACCESS_SECRET: 'A1'.repeat(24),
  JWT_REFRESH_SECRET: 'B2'.repeat(24),
  SMTP_HOST: 'smtp.bbs.gov.bd',
  SMTP_USER: 'meeting@bbs.gov.bd',
  SMTP_PASSWORD: 'Smtp-' + 'w'.repeat(20),
  MAIL_FROM: 'BBS <no-reply@bbs.gov.bd>',
  MAIL_DRY_RUN: 'false',
  SWAGGER_ENABLED: 'false',
  DEFAULT_OFFICER_PASSWORD: 'Testpass2026',
});

/** The thrown message, for checks on its text. */
function errorOf(env: Record<string, string>): string {
  try {
    validateEnv(env);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  return '';
}

const envExample = parseExample(
  readFileSync(join(__dirname, '..', '..', '.env.example'), 'utf8'),
);

describe('production start-up refusals (v1.22.1)', () => {
  it('accepts a safe production config', () => {
    expect(errorOf(prod())).toBe('');
  });

  it('refuses E2E_TEST_HOOKS=true', () => {
    expect(errorOf({ ...prod(), E2E_TEST_HOOKS: 'true' })).toMatch(
      /E2E_TEST_HOOKS must not be true in production/,
    );
  });

  it('refuses a set MAIL_REDIRECT_TO, allows it empty', () => {
    expect(
      errorOf({ ...prod(), MAIL_REDIRECT_TO: 'tester@example.org' }),
    ).toMatch(/MAIL_REDIRECT_TO must be empty in production/);
    expect(errorOf({ ...prod(), MAIL_REDIRECT_TO: '' })).toBe('');
  });

  it.each(['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'DB_PASSWORD'])(
    'refuses a missing %s and names it',
    (key) => {
      const env = prod();
      delete env[key];
      expect(errorOf(env)).toContain(key);
    },
  );

  it('refuses a JWT secret shorter than 32 characters', () => {
    expect(errorOf({ ...prod(), JWT_ACCESS_SECRET: 'Z'.repeat(31) })).toMatch(
      /JWT_ACCESS_SECRET.*at least 32/,
    );
  });

  it('refuses the JWT placeholders of backend/.env.example', () => {
    for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
      const placeholder = envExample.get(key);
      expect(placeholder).toBeTruthy();
      // Refused (by the length rule and/or the placeholder check); the message names the variable.
      const msg = errorOf({ ...prod(), [key]: placeholder! });
      expect(msg).toContain(key);
    }
  });

  it.each([
    ['DB_PASSWORD', 'change-me-please-now'],
    ['SMTP_PASSWORD', '<smtp password>'],
    ['JWT_ACCESS_SECRET', 'replace-with-a-long-random-value-0123456789'],
    ['DEFAULT_OFFICER_PASSWORD', 'Changeme2026'],
  ])('refuses a placeholder-looking %s', (key, value) => {
    expect(errorOf({ ...prod(), [key]: value })).toContain(
      `${key} is still a placeholder`,
    );
  });

  it('refuses SMTP_USER without SMTP_PASSWORD when mail is really sent', () => {
    expect(errorOf({ ...prod(), SMTP_PASSWORD: '' })).toMatch(
      /SMTP_PASSWORD is required/,
    );
    expect(
      errorOf({ ...prod(), SMTP_PASSWORD: '', MAIL_DRY_RUN: 'true' }),
    ).toBe('');
  });

  it('never puts a secret value into the error message', () => {
    const secret = 'replace-with-' + 'S3cretValue'.repeat(4);
    const msg = errorOf({
      ...prod(),
      DB_PASSWORD: secret,
      SMTP_PASSWORD: '',
      MAIL_REDIRECT_TO: 'tester@example.org',
      JWT_REFRESH_SECRET: 'short',
    });
    expect(msg).not.toBe('');
    expect(msg).not.toContain(secret);
    expect(msg).not.toContain('S3cretValue');
    expect(msg).not.toContain('tester@example.org');
  });

  it('development is not affected by the new checks', () => {
    expect(
      errorOf({
        ...prod(),
        NODE_ENV: 'development',
        APP_URL: 'http://localhost:4000',
        FRONTEND_URL: 'http://localhost:3000',
        CORS_ORIGINS: 'http://localhost:3000',
        MAIL_REDIRECT_TO: 'tester@example.org',
        DB_PASSWORD: 'change-me',
      }),
    ).toBe('');
  });
});

describe('env-placeholders helpers', () => {
  it('parses KEY=value lines, drops inline comments and quotes', () => {
    const map = parseExample(
      'A=1\n# comment\nB="two"   # note\nC=\r\nlower=x\nD = spaced\n',
    );
    expect([...map.entries()]).toEqual([
      ['A', '1'],
      ['B', 'two'],
      ['C', ''],
      ['D', 'spaced'],
    ]);
  });

  it('reads the example files that exist and skips missing ones', () => {
    const examples = exampleValues([
      join(__dirname, '..', '..', '.env.example'),
      join(__dirname, 'does-not-exist.example'),
    ]);
    expect(examples.get('JWT_ACCESS_SECRET')?.size).toBe(1);
  });

  it('empty is never a placeholder (a missing value is reported by its own rule)', () => {
    expect(isPlaceholder('DB_PASSWORD', '', new Map())).toBe(false);
  });
});
