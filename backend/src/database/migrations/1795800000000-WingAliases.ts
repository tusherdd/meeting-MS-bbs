import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * v1.24 part 4 (SPEC.md §6.12, §7): extra names of a wing ("অন্য নাম") for the notice matching.
 * One alias belongs to one wing (unique normalized key); deleted with its wing.
 */
export class WingAliases1795800000000 implements MigrationInterface {
  name = 'WingAliases1795800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "wing_aliases" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "wingId" uuid NOT NULL, "name" character varying(200) NOT NULL, "nameKey" character varying(200) NOT NULL, CONSTRAINT "PK_9f5ecadc6b084ea300180993fd8" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_wing_aliases_wingId" ON "wing_aliases" ("wingId") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_wing_aliases_nameKey" ON "wing_aliases" ("nameKey") `,
    );
    await queryRunner.query(
      `ALTER TABLE "wing_aliases" ADD CONSTRAINT "FK_5d006a79d1401ab6b6dd4ceea80" FOREIGN KEY ("wingId") REFERENCES "wings"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "wing_aliases" DROP CONSTRAINT "FK_5d006a79d1401ab6b6dd4ceea80"`,
    );
    await queryRunner.query(`DROP INDEX "public"."UQ_wing_aliases_nameKey"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_wing_aliases_wingId"`);
    await queryRunner.query(`DROP TABLE "wing_aliases"`);
  }
}
