/**
 * Environment for the REAL storage cleanup e2e (v1.23, SPEC.md §6.14). It runs only through
 * `npm run test:e2e:cleanup` (run.mjs), which starts a throwaway PostgreSQL server in a temporary
 * folder and passes its port and the temporary upload folders in STORAGE_CHECK_* variables.
 * The secrets and safe test defaults come from loadE2eEnv() (backend/.env + .env.test, mail dry run,
 * no Anthropic key, scheduler off); the database and both upload folders are then replaced, so the
 * dev database, the shared test database and the dev / test upload folders are never touched.
 */
import { parse } from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { loadE2eEnv } from '../e2e-env';

export const CHECK_DB = 'bbs_storage_check_test';

function need(name: string): string {
  const value = process.env[name]?.trim();
  if (!value)
    throw new Error(
      `storage cleanup e2e: ${name} is not set (run it with npm run test:e2e:cleanup)`,
    );
  return value;
}

export function loadCleanupEnv(): void {
  const port = need('STORAGE_CHECK_DB_PORT');
  const user = need('STORAGE_CHECK_DB_USER');
  const uploadDir = need('STORAGE_CHECK_UPLOAD_DIR');
  const decisionDir = need('STORAGE_CHECK_DECISION_DIR');
  if (!isAbsolute(uploadDir) || !isAbsolute(decisionDir))
    throw new Error('storage cleanup e2e: the upload folders must be absolute');

  // Safety net: never the port of the dev / test PostgreSQL server.
  const devFile = join(__dirname, '..', '..', '.env');
  const devPort = existsSync(devFile)
    ? parse(readFileSync(devFile)).DB_PORT?.trim()
    : undefined;
  if (port === (devPort || '5432'))
    throw new Error(
      'storage cleanup e2e: STORAGE_CHECK_DB_PORT must not be the dev database port',
    );

  loadE2eEnv();
  Object.assign(process.env, {
    DB_HOST: '127.0.0.1',
    DB_PORT: port,
    DB_USER: user,
    DB_NAME: CHECK_DB,
    UPLOAD_DIR: uploadDir,
    DECISION_UPLOAD_DIR: decisionDir,
  });
}
