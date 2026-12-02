import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  groupGuestsForBackfill,
  type BackfillGuestRow,
} from '../../modules/guests/guest-backfill';

/**
 * v1.24 part 3 (SPEC.md §6.15, §7): the guest directory "অতিথি তালিকা".
 * - guest_contacts (+ unique lower(email) when present, CHECK lower-case email);
 * - meeting_guests: designation and email become optional, + organization, emailFromDirectory and
 *   guestContactId (ON DELETE SET NULL: the meeting keeps its own copy of the details);
 * - backfill: every existing meeting guest goes into the directory, deduplicated by email (all
 *   existing guests have one), and is linked. useCount = number of meetings, lastUsedAt = the
 *   latest row, createdById = the organizer of the first meeting, details from the latest row.
 */
export class GuestDirectory1795700000000 implements MigrationInterface {
  name = 'GuestDirectory1795700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "guest_contacts" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "name" character varying(200) NOT NULL, "designation" character varying(200), "organization" character varying(200), "email" character varying(254), "phone" character varying(30), "nameKey" character varying(200) NOT NULL, "organizationKey" character varying(200) NOT NULL DEFAULT '', "createdById" uuid, "useCount" integer NOT NULL DEFAULT '0', "lastUsedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "CHK_guest_contacts_email_lowercase" CHECK ("email" = lower(btrim("email"))), CONSTRAINT "PK_5deed657892ef067faee372fe3c" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_guest_contacts_nameKey" ON "guest_contacts" ("nameKey") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_guest_contacts_email" ON "guest_contacts" (lower("email")) WHERE "email" IS NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "guest_contacts" ADD CONSTRAINT "FK_fafd6dd5359b359b081c4239e33" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `ALTER TABLE "meeting_guests" ADD "organization" character varying(200)`,
    );
    await queryRunner.query(
      `ALTER TABLE "meeting_guests" ADD "emailFromDirectory" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "meeting_guests" ADD "guestContactId" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "meeting_guests" ALTER COLUMN "designation" DROP NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "meeting_guests" ALTER COLUMN "email" DROP NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_meeting_guests_guestContactId" ON "meeting_guests" ("guestContactId") `,
    );
    await queryRunner.query(
      `ALTER TABLE "meeting_guests" ADD CONSTRAINT "FK_7ccb45f0bc7f93ad507e862158f" FOREIGN KEY ("guestContactId") REFERENCES "guest_contacts"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );

    await backfill(queryRunner);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "meeting_guests" DROP CONSTRAINT "FK_7ccb45f0bc7f93ad507e862158f"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_meeting_guests_guestContactId"`,
    );
    // Rows added after v1.24 may lack an email (they could never be stored before): they go.
    await queryRunner.query(
      `DELETE FROM "meeting_guests" WHERE "email" IS NULL`,
    );
    await queryRunner.query(
      `UPDATE "meeting_guests" SET "designation" = '' WHERE "designation" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "meeting_guests" ALTER COLUMN "email" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "meeting_guests" ALTER COLUMN "designation" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "meeting_guests" DROP COLUMN "guestContactId"`,
    );
    await queryRunner.query(
      `ALTER TABLE "meeting_guests" DROP COLUMN "emailFromDirectory"`,
    );
    await queryRunner.query(
      `ALTER TABLE "meeting_guests" DROP COLUMN "organization"`,
    );
    await queryRunner.query(
      `ALTER TABLE "guest_contacts" DROP CONSTRAINT "FK_fafd6dd5359b359b081c4239e33"`,
    );
    await queryRunner.query(`DROP INDEX "public"."UQ_guest_contacts_email"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_guest_contacts_nameKey"`);
    await queryRunner.query(`DROP TABLE "guest_contacts"`);
  }
}

async function backfill(queryRunner: QueryRunner): Promise<void> {
  const rows = (await queryRunner.query(
    `SELECT g."id", g."name", g."designation", g."email", m."organizerId", g."createdAt"
       FROM "meeting_guests" g JOIN "meetings" m ON m."id" = g."meetingId"
      ORDER BY g."createdAt" ASC, g."id" ASC`,
  )) as BackfillGuestRow[];
  for (const g of groupGuestsForBackfill(rows)) {
    const inserted = (await queryRunner.query(
      `INSERT INTO "guest_contacts" ("name", "designation", "email", "nameKey", "organizationKey", "createdById", "useCount", "lastUsedAt")
       VALUES ($1, $2, $3, $4, '', $5, $6, $7) RETURNING "id"`,
      [
        g.name,
        g.designation,
        g.email,
        g.nameKey,
        g.createdById,
        g.useCount,
        g.lastUsedAt,
      ],
    )) as Array<{ id: string }>;
    await queryRunner.query(
      `UPDATE "meeting_guests" SET "guestContactId" = $1 WHERE "id" = ANY($2::uuid[])`,
      [inserted[0].id, g.rowIds],
    );
  }
}
