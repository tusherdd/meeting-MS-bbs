/**
 * Once before the storage cleanup e2e: migrate the throwaway database (fresh, created by run.mjs).
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { validateEnv } from '../../src/config/env.validation';
import { buildDataSourceOptions } from '../../src/database/typeorm-options';
import { CHECK_DB, loadCleanupEnv } from './cleanup-env';

export default async function globalSetup(): Promise<void> {
  loadCleanupEnv();
  const env = validateEnv(process.env);
  if (env.DB_NAME !== CHECK_DB)
    throw new Error(
      'storage cleanup e2e: refusing to migrate another database',
    );
  const ds = new DataSource({ ...buildDataSourceOptions(env), logging: false });
  await ds.initialize();
  try {
    await ds.runMigrations({ transaction: 'each' });
  } finally {
    await ds.destroy();
  }
}
