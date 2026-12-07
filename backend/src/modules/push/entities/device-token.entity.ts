import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  type Relation,
} from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { User } from '../../users/entities/user.entity';

/**
 * v1.26 (SPEC.md §6.5, §7): one phone (Firebase Cloud Messaging token) of an officer. A token
 * belongs to one user at a time: registering it again for another account moves it (shared
 * phone / account switch). Deleted with its user, on logout and when Firebase reports it invalid.
 */
@Entity('device_tokens')
export class DeviceToken extends BaseEntity {
  @Index('IDX_device_tokens_userId')
  @Column({ type: 'uuid' })
  userId!: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user!: Relation<User>;

  @Index('UQ_device_tokens_token', { unique: true })
  @Column({ type: 'varchar', length: 512 })
  token!: string;

  /** Only 'android' for now. */
  @Column({ type: 'varchar', length: 20 })
  platform!: string;

  @Column({ type: 'varchar', length: 40, nullable: true })
  appVersion!: string | null;

  /** Last time the app registered this token (every app start / login). */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  lastSeenAt!: Date;
}
