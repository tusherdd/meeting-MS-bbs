import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * v1.26 part A (SPEC.md §6.5, §7): push notifications to the Android app.
 * - device_tokens: one Firebase token per phone, owned by one user (deleted with the user).
 * - meeting_reminders: reminders already sent; unique (meetingId, kind, startAt) so each
 *   reminder goes out at most once (deleted with the meeting).
 */
export class PushNotifications1795900000000 implements MigrationInterface {
  name = 'PushNotifications1795900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "device_tokens" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "userId" uuid NOT NULL, "token" character varying(512) NOT NULL, "platform" character varying(20) NOT NULL, "appVersion" character varying(40), "lastSeenAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_84700be257607cfb1f9dc2e52c3" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_device_tokens_userId" ON "device_tokens" ("userId") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_device_tokens_token" ON "device_tokens" ("token") `,
    );
    await queryRunner.query(
      `ALTER TABLE "device_tokens" ADD CONSTRAINT "FK_511957e3e8443429dc3fb00120c" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `CREATE TABLE "meeting_reminders" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "meetingId" uuid NOT NULL, "kind" character varying(20) NOT NULL, "startAt" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "PK_c37542596731a5173a7ea82a54f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_meeting_reminders_meetingId_kind_startAt" ON "meeting_reminders" ("meetingId", "kind", "startAt") `,
    );
    await queryRunner.query(
      `ALTER TABLE "meeting_reminders" ADD CONSTRAINT "FK_3488f8281744b65fe34ba632ff1" FOREIGN KEY ("meetingId") REFERENCES "meetings"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "meeting_reminders" DROP CONSTRAINT "FK_3488f8281744b65fe34ba632ff1"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."UQ_meeting_reminders_meetingId_kind_startAt"`,
    );
    await queryRunner.query(`DROP TABLE "meeting_reminders"`);
    await queryRunner.query(
      `ALTER TABLE "device_tokens" DROP CONSTRAINT "FK_511957e3e8443429dc3fb00120c"`,
    );
    await queryRunner.query(`DROP INDEX "public"."UQ_device_tokens_token"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_device_tokens_userId"`);
    await queryRunner.query(`DROP TABLE "device_tokens"`);
  }
}
