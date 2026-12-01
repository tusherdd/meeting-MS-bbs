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

/** v1.23 part 1 (SPEC.md §6.14): the cleanup removes files only inside the storage root. */
describe('DecisionStorageService.removeChecked (path safety)', () => {
  let base: string;
  let storage: DecisionStorageService;
  const MEETING = '11111111-2222-4333-8444-555555555555';

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'decision-storage-'));
    storage = new DecisionStorageService({
      get: (key: keyof EnvVars) =>
        key === 'DECISION_UPLOAD_DIR'
          ? join(base, 'private')
          : join(base, 'public'),
    } as unknown as ConfigService<EnvVars, true>);
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  it('removes a stored file', async () => {
    const name = await storage.save(MEETING, Buffer.from('%PDF'), '.pdf');
    expect(await storage.removeChecked(MEETING, name, 'decisions')).toBe(
      'removed',
    );
    expect(existsSync(join(base, 'private', MEETING, name))).toBe(false);
  });

  it('treats a file missing on disk as already removed (not an error)', async () => {
    expect(
      await storage.removeChecked(
        MEETING,
        'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.pdf',
        'notices',
      ),
    ).toBe('missing');
  });

  it('refuses names and ids that could leave the storage folder', async () => {
    expect(
      await storage.removeChecked(MEETING, '../../etc/passwd', 'decisions'),
    ).toBe('unsafe');
    expect(
      await storage.removeChecked(
        '../outside',
        'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.pdf',
        'attachments',
      ),
    ).toBe('unsafe');
  });
});
