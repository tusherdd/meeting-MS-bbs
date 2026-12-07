import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * v1.26 part C (SPEC.md §6.2): the officer changes the login email themselves, with the current
 * password and a verification link to the NEW address (no admin approval any more).
 * - users: pendingLoginEmail (lowercase), loginEmailTokenHash (SHA-256 of the single-use token),
 *   loginEmailTokenExpiresAt (24 h).
 * - change_requests: LOGIN_EMAIL requests still PENDING are cancelled with a note (the officer
 *   sees it in the request history) and one audit entry each (actor = system). They are not
 *   applied: the new address was never verified. Decided requests stay untouched as history.
 */
export class LoginEmailSelfService1796000000000 implements MigrationInterface {
  name = 'LoginEmailSelfService1796000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" ADD "pendingLoginEmail" character varying(254)`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD "loginEmailTokenHash" character varying(128)`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD "loginEmailTokenExpiresAt" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" ADD CONSTRAINT "CHK_users_pendingLoginEmail_lowercase" CHECK ("pendingLoginEmail" = lower("pendingLoginEmail"))`,
    );

    // Pending admin-approval requests for the login email: cancel them (see class comment).
    await queryRunner.query(
      `WITH cancelled AS (
         UPDATE "change_requests"
            SET "status" = 'CANCELLED', "reviewNote" = $1, "reviewedAt" = now(), "updatedAt" = now()
          WHERE "type" = 'LOGIN_EMAIL' AND "status" = 'PENDING'
          RETURNING "id", "userId"
       )
       INSERT INTO "audit_logs" ("actorId", "action", "entityType", "entityId", "before", "after")
       SELECT NULL, 'CHANGE_REQUEST_CANCEL', 'change_request', c."id"::text,
              '{"status":"PENDING"}'::jsonb,
              jsonb_build_object('status', 'CANCELLED', 'reason', 'v1.26-login-email-self-service', 'userId', c."userId")
         FROM cancelled c`,
      [CANCEL_NOTE],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Cancelled requests are not reopened: their verification never happened.
    await queryRunner.query(
      `ALTER TABLE "users" DROP CONSTRAINT "CHK_users_pendingLoginEmail_lowercase"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "loginEmailTokenExpiresAt"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "loginEmailTokenHash"`,
    );
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN "pendingLoginEmail"`,
    );
  }
}

/** Shown to the officer in the request history (user-facing, Bangla). */
const CANCEL_NOTE =
  'স্বয়ংক্রিয়ভাবে বাতিল: Login Email এখন Admin-এর অনুমোদন ছাড়াই Profile-এর "লগইন ও নিরাপত্তা" অংশ থেকে বদলানো যায় (নতুন ঠিকানায় যাচাই Link যাবে)। প্রয়োজনে সেখান থেকে আবার চেষ্টা করুন।';
