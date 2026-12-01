import type { EntityManager } from 'typeorm';
import { decisionFileFlags } from './decision-viewable';

/** v1.17 viewable minutes; v1.23 (SPEC.md §6.14): files removed by the storage cleanup. */
describe('decisionFileFlags', () => {
  const manager = (
    rows: Array<{ meetingId: string; mime: string; deletedAt: Date | null }>,
  ) =>
    ({
      getRepository: () => ({ find: jest.fn().mockResolvedValue(rows) }),
    }) as unknown as EntityManager;
  const gone = new Date('2026-12-01T20:00:00Z');

  it('no ids → empty sets', async () => {
    const flags = await decisionFileFlags(manager([]), []);
    expect(flags.viewable.size).toBe(0);
    expect(flags.removed.size).toBe(0);
  });

  it('only stored PDF / image files are viewable; all removed → removed', async () => {
    const flags = await decisionFileFlags(
      manager([
        { meetingId: 'stored', mime: 'application/pdf', deletedAt: null },
        { meetingId: 'mixed', mime: 'application/pdf', deletedAt: gone },
        { meetingId: 'mixed', mime: 'image/png', deletedAt: null },
        { meetingId: 'gone', mime: 'application/pdf', deletedAt: gone },
        { meetingId: 'gone', mime: 'image/jpeg', deletedAt: gone },
      ]),
      ['stored', 'mixed', 'gone'],
    );
    expect([...flags.viewable].sort()).toEqual(['mixed', 'stored']);
    expect([...flags.removed]).toEqual(['gone']);
  });
});
