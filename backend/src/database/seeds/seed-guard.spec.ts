import { checkSeedGuard, SEED_FORCE_FLAG } from './seed-guard';

describe('checkSeedGuard (v1.26: seed on a live production database)', () => {
  it('development / test: always runs, no warning', () => {
    for (const nodeEnv of ['development', 'test', undefined]) {
      expect(checkSeedGuard({ nodeEnv, existingUsers: 120, argv: [] })).toEqual(
        { run: true, warning: null },
      );
    }
  });

  it('production with an empty database: runs (first install)', () => {
    expect(
      checkSeedGuard({ nodeEnv: 'production', existingUsers: 0, argv: [] }),
    ).toEqual({ run: true, warning: null });
  });

  it('production with users and no --force: refuses with a Bangla + English warning', () => {
    const result = checkSeedGuard({
      nodeEnv: 'production',
      existingUsers: 5,
      argv: ['node', 'seed.ts'],
    });
    expect(result.run).toBe(false);
    expect(result.warning).toContain('সতর্কতা');
    expect(result.warning).toContain('WARNING');
    expect(result.warning).toContain(`npm run seed -- ${SEED_FORCE_FLAG}`);
  });

  it('production with users and --force: runs, still warns', () => {
    const result = checkSeedGuard({
      nodeEnv: 'production',
      existingUsers: 5,
      argv: ['node', 'seed.ts', SEED_FORCE_FLAG],
    });
    expect(result.run).toBe(true);
    expect(result.warning).toContain('WARNING');
  });

  it('a look-alike argument is not --force', () => {
    expect(
      checkSeedGuard({
        nodeEnv: 'production',
        existingUsers: 1,
        argv: ['--forced', '-f'],
      }).run,
    ).toBe(false);
  });
});
