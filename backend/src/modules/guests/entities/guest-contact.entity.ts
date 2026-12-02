import { Check, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { lowercaseTransformer } from '../../../common/entities/lowercase.transformer';
import { User } from '../../users/entities/user.entity';

/**
 * The guest directory "অতিথি তালিকা" (v1.24 part 3, SPEC.md §6.15): every guest officer ever added
 * to a meeting, deduplicated (same email; else same name key + organization key). Meetings keep
 * their own copy of the details (meeting_guests), so editing, merging or deleting an entry never
 * changes past meetings, PDFs or reports.
 *
 * Created by migration GuestDirectory1795700000000; the partial unique index on lower(email) is
 * declared there (synchronize: false).
 */
@Entity('guest_contacts')
@Check('CHK_guest_contacts_email_lowercase', `"email" = lower(btrim("email"))`)
@Index('UQ_guest_contacts_email', { synchronize: false })
export class GuestContact extends BaseEntity {
  /** Required free text: a person's name or a description ("… মন্ত্রণালয়ের একজন প্রতিনিধি"). */
  @Column({ type: 'varchar', length: 200 })
  name!: string;

  @Column({ type: 'varchar', length: 200, nullable: true })
  designation!: string | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  organization!: string | null;

  /** Lower-cased; unique when present. */
  @Column({
    type: 'varchar',
    length: 254,
    nullable: true,
    transformer: lowercaseTransformer,
  })
  email!: string | null;

  @Column({ type: 'varchar', length: 30, nullable: true })
  phone!: string | null;

  /** guestTextKey(name) — dedupe and search. */
  @Index('IDX_guest_contacts_nameKey')
  @Column({ type: 'varchar', length: 200 })
  nameKey!: string;

  /** guestTextKey(organization), '' when there is none. */
  @Column({ type: 'varchar', length: 200, default: '' })
  organizationKey!: string;

  @Column({ type: 'uuid', nullable: true })
  createdById!: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'createdById' })
  createdBy?: User | null;

  /** How many times the entry was added to a meeting. */
  @Column({ type: 'int', default: 0 })
  useCount!: number;

  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt!: Date | null;
}
