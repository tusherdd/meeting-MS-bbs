import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  type Relation,
} from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { Meeting } from './meeting.entity';

export enum ReminderKind {
  /** About 24 hours before the start. */
  DAY_BEFORE = 'DAY_BEFORE',
  /** Within the last hour before the start. */
  HOUR_BEFORE = 'HOUR_BEFORE',
}

/**
 * v1.26 (SPEC.md §6.5): a reminder that was sent. The row is written BEFORE the push, and the
 * unique (meetingId, kind, startAt) makes every reminder go out at most once — also across
 * restarts and with several API processes. A new start time is a new reminder.
 */
@Entity('meeting_reminders')
@Index(
  'UQ_meeting_reminders_meetingId_kind_startAt',
  ['meetingId', 'kind', 'startAt'],
  { unique: true },
)
export class MeetingReminder extends BaseEntity {
  @Column({ type: 'uuid' })
  meetingId!: string;

  @ManyToOne(() => Meeting, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'meetingId' })
  meeting!: Relation<Meeting>;

  @Column({ type: 'varchar', length: 20 })
  kind!: ReminderKind;

  /** The meeting's start time the reminder was for. */
  @Column({ type: 'timestamptz' })
  startAt!: Date;
}
