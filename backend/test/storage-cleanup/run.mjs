#!/usr/bin/env node
/**
 * `npm run test:e2e:cleanup` — the REAL storage cleanup e2e (v1.23, SPEC.md §6.14) on a SEPARATE,
 * fresh database: a throwaway PostgreSQL server (initdb) in a temporary folder on a free port, plus
 * temporary upload folders. The dev database, the shared test database and the dev / test upload
 * folders are never touched. Everything is stopped and deleted afterwards, also when a test fails.
 * Needs the PostgreSQL server tools (initdb, pg_ctl, createdb) on PATH (developer machine only).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const USER = 'bbs_check';
const DB = 'bbs_storage_check_test';
const backend = join(import.meta.dirname, '..', '..');

// LC_ALL: PostgreSQL on macOS refuses to start without a valid locale in the environment.
const PG_ENV = { ...process.env, LC_ALL: 'C' };

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { stdio: 'inherit', env: PG_ENV, ...opts });
  if (res.error) throw new Error(`${cmd}: ${res.error.message}`);
  return res.status ?? 1;
}

function must(cmd, args, opts) {
  const status = run(cmd, args, opts);
  if (status !== 0) throw new Error(`${cmd} failed (exit ${status})`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

const root = mkdtempSync(join(tmpdir(), 'bbs-storage-check-'));
const data = join(root, 'pgdata');
const uploads = join(root, 'uploads');
const decisions = join(root, 'storage');
let started = false;
let status = 1;
try {
  mkdirSync(uploads);
  mkdirSync(decisions);
  const port = String(await freePort());
  must('initdb', ['-D', data, '-U', USER, '--auth=trust', '-E', 'UTF8', '--no-locale'], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  must('pg_ctl', [
    '-D', data, '-l', join(root, 'postgres.log'), '-w',
    // TCP on 127.0.0.1 only; no Unix socket (macOS temp paths are too long for one).
    '-o', `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c fsync=off`,
    'start',
  ], { stdio: ['ignore', 'ignore', 'inherit'] });
  started = true;
  must('createdb', ['-h', '127.0.0.1', '-p', port, '-U', USER, DB]);
  console.log(`storage cleanup e2e: throwaway PostgreSQL on 127.0.0.1:${port}, database ${DB}`);

  status = run(
    process.execPath,
    ['node_modules/jest/bin/jest.js', '--config', './test/storage-cleanup/jest.json', '--runInBand'],
    {
      cwd: backend,
      env: {
        ...process.env,
        STORAGE_CHECK_DB_PORT: port,
        STORAGE_CHECK_DB_USER: USER,
        STORAGE_CHECK_UPLOAD_DIR: uploads,
        STORAGE_CHECK_DECISION_DIR: decisions,
      },
    },
  );
} catch (err) {
  console.error(`storage cleanup e2e: ${err.message}`);
  const log = join(root, 'postgres.log');
  if (existsSync(log)) console.error(readFileSync(log, 'utf8').split('\n').slice(-15).join('\n'));
  status = 1;
} finally {
  if (started) run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop'], { stdio: ['ignore', 'ignore', 'inherit'] });
  rmSync(root, { recursive: true, force: true });
  console.log('storage cleanup e2e: throwaway database and temporary folders removed');
}
process.exit(status);
