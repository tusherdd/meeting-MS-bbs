import { ConfigService } from '@nestjs/config';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EnvVars } from '../../config/env.validation';
import { DecisionStorageService } from './decision-storage.service';

/** v1.22.1: the private upload folders exist right after startup (Linux and Windows). */
describe('DecisionStorageService startup folders', () => {
  let base: string;

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'decision-storage-'));
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  const config = (values: Partial<Record<keyof EnvVars, string>>) =>
    ({
      get: (key: keyof EnvVars) => values[key],
    }) as unknown as ConfigService<EnvVars, true>;

  it('creates the root and the notices / attachments folders on construction', () => {
    const root = join(base, 'private', 'decisions');
    new DecisionStorageService(
      config({ DECISION_UPLOAD_DIR: root, UPLOAD_DIR: join(base, 'public') }),
    );
    expect(existsSync(root)).toBe(true);
    expect(existsSync(join(root, 'notices'))).toBe(true);
    expect(existsSync(join(root, 'attachments'))).toBe(true);
  });

  it('refuses a private folder inside the public (statically served) UPLOAD_DIR', () => {
    const pub = join(base, 'public');
    expect(
      () =>
        new DecisionStorageService(
          config({
            DECISION_UPLOAD_DIR: join(pub, 'decisions'),
            UPLOAD_DIR: pub,
          }),
        ),
    ).toThrow(/must not be inside or contain UPLOAD_DIR/);
  });
});
