import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * v1.23 part 1 (SPEC.md §6.14, §7): soft delete for meeting files. The nightly storage cleanup
 * removes the bytes from disk and keeps the row with `deletedAt` + `deletedReason`
 * (e.g. STORAGE_LIMIT). Existing rows stay NULL (= still stored).
 */
export class FileSoftDelete1795600000000 implements MigrationInterface {
  name = 'FileSoftDelete1795600000000';

  private readonly tables = [
    'meeting_decision_files',
    'meeting_notice_files',
    'meeting_attachments',
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of this.tables) {
      await queryRunner.query(
        `ALTER TABLE "${table}" ADD "deletedAt" TIMESTAMP WITH TIME ZONE`,
      );
      await queryRunner.query(
        `ALTER TABLE "${table}" ADD "deletedReason" character varying(30)`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [...this.tables].reverse()) {
      await queryRunner.query(
        `ALTER TABLE "${table}" DROP COLUMN "deletedReason"`,
      );
      await queryRunner.query(`ALTER TABLE "${table}" DROP COLUMN "deletedAt"`);
    }
  }
}
