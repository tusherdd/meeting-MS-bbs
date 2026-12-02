import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  type Relation,
} from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { lowercaseTransformer } from '../../../common/entities/lowercase.transformer';
import { GuestContact } from '../../guests/entities/guest-contact.entity';
import { Meeting } from './meeting.entity';

/**
 * A guest officer (অতিথি কর্মকর্তা, SPEC.md §6.7): someone invited to a meeting who has no account.
 * Guests receive meeting mails only; they never take part in the conflict engine, are not
 * counted in statistics and cannot log in.
 *
 * Further constraints created by migration MeetingGuests1794802927549 (not expressible as decorators,
 * hence `synchronize: false` so migration:generate leaves them alone):
 * - unique (meetingId, lower(email)): one guest per address per meeting (rows without an email,
 *   v1.24, are not limited);
 * - partial unique (meetingId) WHERE isChair: at most one guest chair per meeting;
 * - a deferred constraint trigger: a meeting never has an officer chair (meetings.chairId) and a
 *   guest chair at the same time.
 */
@Entity('meeting_guests')
@Check('CHK_meeting_guests_email_lowercase', `"email" = lower(btrim("email"))`)
@Index('UQ_meeting_guests_meetingId_email', { synchronize: false })
@Index('UQ_meeting_guests_one_chair', { synchronize: false })
export class MeetingGuest extends BaseEntity {
  @Index('IDX_meeting_guests_meetingId')
  @Column({ type: 'uuid' })
  meetingId!: string;

  @ManyToOne(() => Meeting, (meeting) => meeting.guests, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'meetingId' })
  meeting!: Relation<Meeting>;

  @Column({ type: 'varchar', length: 200 })
  name!: string;

  /** v1.24: optional. */
  @Column({ type: 'varchar', length: 200, nullable: true })
  designation!: string | null;

  /** v1.24: optional. */
  @Column({ type: 'varchar', length: 200, nullable: true })
  organization!: string | null;

  /** Stored lowercased (like users' emails). v1.24: optional — a guest without one gets no mail. */
  @Column({
    type: 'varchar',
    length: 254,
    nullable: true,
    transformer: lowercaseTransformer,
  })
  email!: string | null;

  /**
   * v1.24: the email was filled by the server from the guest directory (the user picked an entry
   * and did not type one). Only admins see such an address (SPEC.md §6.15).
   */
  @Column({ type: 'boolean', default: false })
  emailFromDirectory!: boolean;

  /** v1.24: the directory entry ("অতিথি তালিকা"); the details above are this meeting's own copy. */
  @Index('IDX_meeting_guests_guestContactId')
  @Column({ type: 'uuid', nullable: true })
  guestContactId!: string | null;

  @ManyToOne(() => GuestContact, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'guestContactId' })
  guestContact?: GuestContact | null;

  @Column({ type: 'boolean', default: false })
  isChair!: boolean;
}
