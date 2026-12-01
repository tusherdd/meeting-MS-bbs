import type { EntityManager } from 'typeorm';
import { noticeMimes } from './notice-mime';

describe('noticeMimes (v1.17, v1.23 removed flag)', () => {
  const manager = (
    rows: Array<{ meetingId: string; mime: string; deletedAt?: Date | null }>,
  ) => {
    const find = jest
      .fn()
      .mockResolvedValue(rows.map((r) => ({ deletedAt: null, ...r })));
    return {
      find,
      manager: {
        getRepository: () => ({ find }),
      } as unknown as EntityManager,
    };
  };

  it('no ids → no query, empty map', async () => {
    const m = manager([]);
    expect((await noticeMimes(m.manager, [])).size).toBe(0);
    expect(m.find).not.toHaveBeenCalled();
  });

  it('maps meeting id → mime and removed, one query for unique ids', async () => {
    const m = manager([
      { meetingId: 'a', mime: 'application/pdf' },
      {
        meetingId: 'b',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      { meetingId: 'd', mime: 'image/png', deletedAt: new Date() },
    ]);
    const map = await noticeMimes(m.manager, ['a', 'b', 'a', 'd']);
    expect(m.find).toHaveBeenCalledTimes(1);
    expect(map.get('a')).toEqual({ mime: 'application/pdf', removed: false });
    expect(map.get('b')?.mime).toMatch(/wordprocessingml/);
    expect(map.get('d')).toEqual({ mime: 'image/png', removed: true });
    expect(map.has('c')).toBe(false);
  });
});
