import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  type Relation,
} from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { MeetingDecisionFile } from '../../decisions/entities/meeting-decision-file.entity';
import { MeetingNoticeFile } from '../../notices/entities/meeting-notice-file.entity';
import { User } from '../../users/entities/user.entity';
import { MeetingStatus } from '../enums/meeting-status.enum';
import { MeetingGuest } from './meeting-guest.entity';
import { MeetingParticipant } from './meeting-participant.entity';

/**
 * A meeting created by an officer (the organizer). `priority` is a snapshot that drives the
 * conflict engine (SPEC.md §6.3–6.4): the internal chair's designation priority, or the
 * organizer's when the chair is a guest officer or there is no chair (v1.5). Taken on create and
 * again only when the chair changes on edit.
 */
@Entity('meetings')
@Index('IDX_meetings_startAt_endAt_status', ['startAt', 'endAt', 'status'])
@Check('CHK_meetings_endAt_after_startAt', `"endAt" > "startAt"`)
export class Meeting extends BaseEntity {
  @Column({ type: 'varchar', length: 300 })
  title!: string;

  @Column({ type: 'text', nullable: true })
  agenda!: string | null;

  @Column({ type: 'timestamptz' })
  startAt!: Date;

  @Column({ type: 'timestamptz' })
  endAt!: Date;

  /** Free text, typed manually. Not checked for conflicts. */
  @Column({ type: 'varchar', length: 200, nullable: true })
  room!: string | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  onlineLink!: string | null;

  @Column({ type: 'uuid' })
  organizerId!: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'organizerId' })
  organizer!: Relation<User>;

  /** Optional internal chairperson (an officer). Sets the priority (v1.5). A guest chair is
   *  stored on meeting_guests.isChair instead; never both. */
  @Column({ type: 'uuid', nullable: true })
  chairId!: string | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'chairId' })
  chair!: Relation<User> | null;

  /** Lower number = higher priority. */
  @Column({ type: 'int' })
  priority!: number;

  @Column({ type: 'varchar', length: 20, default: MeetingStatus.SCHEDULED })
  status!: MeetingStatus;

  @Column({ type: 'text', nullable: true })
  cancelReason!: string | null;

  /** Notes / minutes, saved when the meeting is completed. */
  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  completedAt!: Date | null;

  /**
   * v1.19 (SPEC.md §6.9): minutes must be uploaded for this meeting. false + no file → no minutes
   * status (never Pending); false + a file → Complete. Uploading is allowed either way.
   */
  @Column({ type: 'boolean', default: true })
  minutesRequired!: boolean;

  @OneToMany(() => MeetingParticipant, (participant) => participant.meeting)
  participants!: Relation<MeetingParticipant>[];

  @OneToMany(() => MeetingGuest, (guest) => guest.meeting)
  guests!: Relation<MeetingGuest>[];

  /** v1.11: decision files (SPEC.md §6.9); counted for the decision status. */
  @OneToMany(() => MeetingDecisionFile, (file) => file.meeting)
  decisionFiles!: Relation<MeetingDecisionFile>[];

  /** Not a column: filled by loadRelationCountAndMap where a query asks for it. */
  decisionFileCount?: number;

  /**
   * v1.13: the uploaded notice "সভার নোটিশ" (SPEC.md §6.8). At most one row (unique meetingId);
   * a OneToMany so list queries can count it like the minutes files.
   */
  @OneToMany(() => MeetingNoticeFile, (file) => file.meeting)
  noticeFiles!: Relation<MeetingNoticeFile>[];

  /** Not a column: 0 or 1, filled by loadRelationCountAndMap. */
  noticeFileCount?: number;

  /** Not a column (v1.17): the notice's mime type, filled by `noticeMimes()` where needed. */
  noticeMime?: string | null;

  /** Not a column (v1.17): a minutes file is PDF / image, filled by `decisionViewableIds()`. */
  decisionViewable?: boolean;

  /** Not a column (v1.23): the notice was removed by the storage cleanup. */
  noticeRemoved?: boolean;

  /** Not a column (v1.23): every minutes file was removed by the storage cleanup. */
  decisionFilesRemoved?: boolean;
}
