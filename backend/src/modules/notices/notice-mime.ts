import { In, type EntityManager } from 'typeorm';
import { MeetingNoticeFile } from './entities/meeting-notice-file.entity';

/** v1.17 / v1.23: the notice's type and whether the storage cleanup removed its bytes. */
export interface NoticeInfo {
  mime: string;
  removed: boolean;
}

/**
 * v1.17 (SPEC.md §6.8): the mime type of each meeting's uploaded notice, so list rows can say
 * "নোটিশ দেখুন" (PDF / image, opens the file viewer) or "নোটিশ ডাউনলোড" (DOCX). v1.23 (§6.14): plus
 * `removed` — the row menu then shows "জায়গা খালি করতে ফাইলটি মুছে ফেলা হয়েছে।" instead. One query
 * for all ids; meetings without a notice are missing from the map.
 */
export async function noticeMimes(
  manager: EntityManager,
  meetingIds: string[],
): Promise<Map<string, NoticeInfo>> {
  const ids = [...new Set(meetingIds)];
  if (ids.length === 0) return new Map();
  const rows = await manager.getRepository(MeetingNoticeFile).find({
    select: { meetingId: true, mime: true, deletedAt: true },
    where: { meetingId: In(ids) },
  });
  return new Map(
    rows.map((r) => [
      r.meetingId,
      { mime: r.mime, removed: Boolean(r.deletedAt) },
    ]),
  );
}
