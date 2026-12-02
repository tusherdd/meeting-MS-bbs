import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../../common/entities/base.entity';
import { Wing } from './wing.entity';

/**
 * v1.24 part 4 (SPEC.md §6.12): an extra name of a wing ("অন্য নাম"), e.g. "আইসিটি উইং" for the
 * Computer Wing, as notices write it. Used only by the notice matching. One alias belongs to one wing
 * (unique normalized key). Created by migration WingAliases1795800000000.
 */
@Entity('wing_aliases')
export class WingAlias extends BaseEntity {
  @Index('IDX_wing_aliases_wingId')
  @Column({ type: 'uuid' })
  wingId!: string;

  @ManyToOne(() => Wing, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'wingId' })
  wing?: Wing;

  @Column({ type: 'varchar', length: 200 })
  name!: string;

  /** guestTextKey(name): normalized, unique across all wings. */
  @Index('UQ_wing_aliases_nameKey', { unique: true })
  @Column({ type: 'varchar', length: 200 })
  nameKey!: string;
}
