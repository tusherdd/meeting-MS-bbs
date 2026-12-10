import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { AuthUser } from '../../../common/types/auth-user';
import { Meeting } from '../entities/meeting.entity';
import { MeetingStatus } from '../enums/meeting-status.enum';
import type { OfflineMeetingsResponseDto } from './offline-meetings.dto';
import {
  OFFLINE_MAX_MEETINGS,
  offlineWindow,
  toOfflineMeeting,
} from './offline-meetings.rules';

/**
 * GET /me/offline-meetings (v1.27 part C, SPEC.md §15): the current user's own meetings (they
 * are one of its people: organizer, chair or member) for the Android app's offline view. Read only,
 * nothing is written or audited (the same data the user already sees on the dashboard).
 */
@Injectable()
export class OfflineMeetingsService {
  constructor(
    @InjectRepository(Meeting) private readonly meetings: Repository<Meeting>,
  ) {}

  async forUser(
    actor: AuthUser,
    now = new Date(),
  ): Promise<OfflineMeetingsResponseDto> {
    const window = offlineWindow(now);
    const base = () =>
      this.meetings
        .createQueryBuilder('m')
        .select('m.id', 'id')
        .where(
          'EXISTS (SELECT 1 FROM meeting_participants mp WHERE mp."meetingId" = m.id AND mp."userId" = :me)',
          { me: actor.id },
        )
        .andWhere('m.endAt > :from AND m.startAt < :to', {
          from: window.from,
          to: window.to,
        })
        .andWhere('NOT (m.status = :cancelled AND m.endAt <= :today)', {
          cancelled: MeetingStatus.CANCELLED,
          today: window.today,
        });

    // Upcoming (from today) first; the past days fill what is left, newest first.
    const upcoming = await base()
      .andWhere('m.endAt > :today')
      .orderBy('m.startAt', 'ASC')
      .addOrderBy('m.id', 'ASC')
      .limit(OFFLINE_MAX_MEETINGS + 1)
      .getRawMany<{ id: string }>();
    const room = Math.max(0, OFFLINE_MAX_MEETINGS - upcoming.length);
    const past = room
      ? await base()
          .andWhere('m.endAt <= :today')
          .orderBy('m.startAt', 'DESC')
          .addOrderBy('m.id', 'DESC')
          .limit(room + 1)
          .getRawMany<{ id: string }>()
      : await base()
          .andWhere('m.endAt <= :today')
          .limit(1)
          .getRawMany<{ id: string }>();
    const truncated =
      upcoming.length > OFFLINE_MAX_MEETINGS || past.length > room;
    const ids = [
      ...upcoming.slice(0, OFFLINE_MAX_MEETINGS),
      ...past.slice(0, room),
    ].map((r) => r.id);

    const rows = ids.length
      ? await this.meetings.find({
          where: { id: In(ids) },
          relations: {
            organizer: { designation: true },
            chair: { designation: true },
            participants: { user: { designation: true } },
            guests: true,
          },
          order: { startAt: 'ASC', id: 'ASC' },
        })
      : [];

    return {
      userId: actor.id,
      generatedAt: now,
      from: window.fromDate,
      to: window.toDate,
      truncated,
      meetings: rows.map(toOfflineMeeting),
    };
  }
}
