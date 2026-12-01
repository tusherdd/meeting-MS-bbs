import { In, type EntityManager } from 'typeorm';
import { MeetingDecisionFile } from './entities/meeting-decision-file.entity';

/** The minutes types the file viewer panel can show (PDF and images); a DOCX is only downloaded. */
const VIEWABLE_DECISION_MIMES: readonly string[] = [
  'application/pdf',
  'image/jpeg',
  'image/png',
];

export interface DecisionFileFlags {
  /** Meetings with at least one STORED minutes file the panel can show. */
  viewable: Set<string>;
  /** v1.23: meetings whose minutes files were ALL removed by the storage cleanup. */
  removed: Set<string>;
}

/**
 * v1.17 (SPEC.md §13.18): the meetings among `meetingIds` with at least one minutes file that the
 * panel can show. The row menu then says "কার্যবিবরণী দেখুন"; with files but none of them viewable
 * (DOCX only) it says "কার্যবিবরণী ডাউনলোড". v1.23 (§6.14): files removed by the storage cleanup
 * are not viewable; when every file is removed the menu shows the "removed" text instead.
 * One query for all ids.
 */
export async function decisionFileFlags(
  manager: EntityManager,
  meetingIds: string[],
): Promise<DecisionFileFlags> {
  const ids = [...new Set(meetingIds)];
  const viewable = new Set<string>();
  const removed = new Set<string>();
  if (ids.length === 0) return { viewable, removed };
  const rows = await manager.getRepository(MeetingDecisionFile).find({
    select: { meetingId: true, mime: true, deletedAt: true },
    where: { meetingId: In(ids) },
  });
  const stored = new Set<string>();
  for (const r of rows) {
    if (r.deletedAt) continue;
    stored.add(r.meetingId);
    if (VIEWABLE_DECISION_MIMES.includes(r.mime)) viewable.add(r.meetingId);
  }
  for (const r of rows) if (!stored.has(r.meetingId)) removed.add(r.meetingId);
  return { viewable, removed };
}
