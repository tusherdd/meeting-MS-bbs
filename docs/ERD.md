# Database ERD — BBS Meeting Schedule System

Source of truth: the TypeORM entities in `backend/src/modules/*/entities/` and **all** migrations in
`backend/src/database/migrations/` (list at the end). Business rules: [`SPEC.md`](../SPEC.md) §6–7.
Last checked against the code: 2026-12-01 (v1.23).

Every table also has `id uuid PK DEFAULT gen_random_uuid()`, `createdAt timestamptz` and
`updatedAt timestamptz` (left out of the boxes below to keep the diagram readable).
All date-times are `timestamptz` (stored in UTC). Status / role / type columns are `varchar`
holding TypeScript enum values (no native Postgres enums).

```mermaid
erDiagram
    designations ||--o{ users : "has (RESTRICT)"
    wings ||--o{ users : "has (RESTRICT)"
    wings ||--o{ wing_aliases : "extra names (CASCADE, v1.24)"

    users ||--o{ user_additional_charges : "holds (CASCADE)"
    designations |o--o{ user_additional_charges : "charge designation (RESTRICT, v1.16)"
    wings |o--o{ user_additional_charges : "charge wing (RESTRICT, v1.16)"
    users ||--o{ refresh_tokens : "owns (CASCADE)"
    users ||--o{ password_reset_tokens : "owns (CASCADE)"
    refresh_tokens |o--o| refresh_tokens : "replacedBy (SET NULL)"

    users ||--o{ change_requests : "requests (RESTRICT)"
    users |o--o{ change_requests : "reviews (SET NULL)"

    users ||--o{ meetings : "organizes (RESTRICT)"
    users |o--o{ meetings : "chairs (SET NULL)"
    meetings ||--o{ meeting_participants : "has (CASCADE)"
    meetings ||--o{ meeting_guests : "guest officers (CASCADE)"
    guest_contacts |o--o{ meeting_guests : "guest directory link (SET NULL, v1.24)"
    users |o--o{ guest_contacts : "created (SET NULL, v1.24)"
    meetings ||--o{ meeting_decision_files : "minutes files (CASCADE)"
    meetings ||--o| meeting_notice_files : "notice file, at most one (CASCADE)"
    meetings ||--o{ meeting_attachments : "other attachments, at most 5 (CASCADE)"
    users ||--o{ meeting_decision_files : "uploads (RESTRICT)"
    users ||--o{ meeting_notice_files : "uploads notice (RESTRICT)"
    users ||--o{ meeting_attachments : "uploads attachment (RESTRICT)"
    users ||--o{ meeting_participants : "attends (RESTRICT)"

    meetings ||--o{ meeting_conflicts : "higher (CASCADE)"
    meetings ||--o{ meeting_conflicts : "lower (CASCADE)"
    users ||--o{ meeting_conflicts : "shared officer (RESTRICT)"

    users ||--o{ notifications : "receives (CASCADE)"
    users |o--o{ audit_logs : "acts (RESTRICT)"
    users |o--o{ app_settings : "last changed by (SET NULL, v1.21)"
    users ||--o{ device_tokens : "phones for push (CASCADE, v1.26)"
    meetings ||--o{ meeting_reminders : "reminders sent (CASCADE, v1.26)"

    designations {
        varchar nameBn
        varchar nameEn
        int priority "lower = higher priority"
        boolean isActive
        enum officeReportScope "v1.15: NONE | WING | OFFICE"
    }
    wings {
        varchar nameBn
        varchar nameEn
        boolean isActive
    }
    wing_aliases {
        uuid wingId FK "indexed (CASCADE)"
        varchar name "extra name used in notices, max 200"
        varchar nameKey UK "normalized; one alias belongs to one wing"
    }
    users {
        varchar loginEmail UK "lowercase CHECK"
        varchar notificationEmail "lowercase CHECK"
        varchar pendingNotificationEmail "nullable"
        varchar notificationEmailTokenHash "select false"
        timestamptz notificationEmailTokenExpiresAt
        varchar pendingLoginEmail "nullable, lowercase CHECK (v1.26)"
        varchar loginEmailTokenHash "select false (v1.26)"
        timestamptz loginEmailTokenExpiresAt "v1.26"
        varchar passwordHash "argon2id, select false"
        varchar nameBn
        varchar nameEn
        varchar mobile "01XXXXXXXXX"
        varchar mobileAlt
        varchar officePhone
        varchar fax
        varchar photoPath
        uuid designationId FK "NULL only for SUPER_ADMIN (CHECK)"
        varchar designationRemark
        uuid wingId FK "nullable"
        text organizationBn
        text organizationEn
        varchar bcsBatch
        varchar role "SUPER_ADMIN | ADMIN | OFFICER"
        boolean isActive
        boolean mustChangePassword
        boolean passwordIsDefault "still on the default officer password"
        int failedLoginCount
        timestamptz lockedUntil "unused (no account lock)"
        timestamptz lastLoginAt
    }
    user_additional_charges {
        uuid userId FK
        uuid designationId FK "v1.16; null only while needsReview"
        uuid wingId FK "v1.16; optional"
        varchar note "v1.16; old text of migrated rows"
        boolean needsReview "v1.16"
    }
    refresh_tokens {
        uuid userId FK "indexed"
        varchar tokenHash UK "select false"
        timestamptz expiresAt
        timestamptz revokedAt
        uuid replacedById FK "nullable"
        varchar userAgent
        varchar ip
    }
    password_reset_tokens {
        uuid userId FK
        varchar tokenHash UK "select false"
        varchar purpose "RESET | SET_INITIAL"
        timestamptz expiresAt
        timestamptz usedAt
    }
    change_requests {
        uuid userId FK
        varchar type "LOGIN_EMAIL | DESIGNATION"
        jsonb newValue
        varchar status "PENDING | APPROVED | REJECTED | CANCELLED"
        uuid reviewedById FK "nullable"
        timestamptz reviewedAt
        text reviewNote
    }
    meetings {
        varchar title
        text agenda
        timestamptz startAt "CHECK endAt > startAt"
        timestamptz endAt
        varchar room
        varchar onlineLink
        uuid organizerId FK
        uuid chairId FK "nullable"
        int priority "snapshot: internal chair's, else organizer's"
        varchar status "SCHEDULED | CANCELLED | COMPLETED"
        text cancelReason
        text notes
        timestamptz cancelledAt
        timestamptz completedAt
        boolean minutesRequired "default true (v1.19)"
    }
    meeting_participants {
        uuid meetingId FK "UK with userId"
        uuid userId FK "indexed"
        varchar role "ORGANIZER | CHAIR | MEMBER"
    }
    meeting_guests {
        uuid meetingId FK "indexed; UK with lower(email)"
        varchar name "required free text, shown exactly as entered"
        varchar designation "nullable since v1.24"
        varchar organization "nullable, v1.24"
        varchar email "lowercased; CHECK; nullable since v1.24 (no email = no mail)"
        boolean emailFromDirectory "v1.24: stored address taken from the directory (admins only see it)"
        uuid guestContactId FK "v1.24, indexed, nullable (SET NULL)"
        boolean isChair "at most one per meeting"
    }
    guest_contacts {
        varchar name "required free text"
        varchar designation "nullable"
        varchar organization "nullable"
        varchar email "lowercased; CHECK; unique when present"
        varchar phone "nullable, max 30"
        varchar nameKey "normalized name, indexed"
        varchar organizationKey "normalized organization, '' when none"
        uuid createdById FK "nullable (SET NULL)"
        int useCount "times added to a meeting"
        timestamptz lastUsedAt "nullable"
    }
    meeting_decision_files {
        uuid meetingId FK "indexed"
        uuid uploadedById FK
        varchar originalName "sanitized, max 200"
        varchar storedName "random uuid + extension"
        varchar mime "PDF | JPEG | PNG; DOCX only in rows from v1.13–v1.21; max 100"
        int size "bytes"
        char sha256 "hex"
        timestamptz deletedAt "v1.23: bytes removed by the storage cleanup (soft delete); null = stored"
        varchar deletedReason "v1.23: e.g. STORAGE_LIMIT; max 30"
    }
    meeting_notice_files {
        uuid meetingId FK "unique: one notice per meeting (v1.13)"
        uuid uploadedById FK "the organizer"
        varchar originalName "sanitized, max 200"
        varchar storedName "random uuid + extension"
        varchar mime "PDF | JPEG | PNG; DOCX only in rows before v1.22"
        int size "bytes"
        char sha256 "hex"
        timestamptz deletedAt "v1.23: bytes removed by the storage cleanup (soft delete); null = stored"
        varchar deletedReason "v1.23: e.g. STORAGE_LIMIT; max 30"
    }
    meeting_attachments {
        uuid meetingId FK "indexed; at most 5 per meeting (v1.17)"
        varchar name "label typed by the organizer, trimmed, normalizeBangla, max 150"
        varchar originalName "sanitized, max 200"
        varchar storedName "random uuid + extension"
        varchar mime "PDF | JPEG | PNG; DOCX only in rows before v1.22"
        int size "bytes"
        char sha256 "hex"
        uuid uploadedById FK "the organizer"
        timestamptz deletedAt "v1.23: bytes removed by the storage cleanup (soft delete); null = stored"
        varchar deletedReason "v1.23: e.g. STORAGE_LIMIT; max 30"
    }
    meeting_conflicts {
        uuid higherMeetingId FK "indexed"
        uuid lowerMeetingId FK "indexed"
        uuid userId FK "indexed with status"
        varchar status "PENDING | RESOLVED"
        timestamptz resolvedAt
    }
    notifications {
        uuid userId FK
        varchar type
        varchar title
        text body
        varchar link
        timestamptz readAt "null = unread"
    }
    email_outbox {
        varchar to
        varchar subject
        text html "nullable, cleared after sending"
        text text "plain-text version, cleared too"
        varchar status "PENDING | SENT | FAILED"
        int attempts
        text lastError
        timestamptz nextAttemptAt
        timestamptz sentAt
    }
    audit_logs {
        uuid actorId FK "nullable"
        varchar action
        varchar entityType
        varchar entityId
        jsonb before
        jsonb after
        varchar ip
    }
    app_settings {
        varchar key "unique, max 100: noticeExtractionMethod; v1.23 storageLimitGb, storageWarningPercent, storageCleanupEnabled, storageWarningSentOn, storageOverLimitSentOn"
        varchar value "max 500; never secrets"
        uuid updatedById FK "nullable"
    }
    device_tokens {
        uuid userId FK "indexed"
        varchar token "unique, max 512 (FCM registration token)"
        varchar platform "android"
        varchar appVersion "nullable, max 40"
        timestamptz lastSeenAt
    }
    meeting_reminders {
        uuid meetingId FK
        varchar kind "DAY_BEFORE | HOUR_BEFORE"
        timestamptz startAt "the start time it was sent for"
    }
```

## Indexes

| Table | Index | Why |
|---|---|---|
| users | `UQ_users_loginEmail` (unique) | login lookup, one account per email |
| users | `CHK_users_designation_required` (check) | every account except the SUPER_ADMIN has a designation (= a meeting priority) |
| designations | `UQ_designations_nameEn_lower` (unique on `lower(nameEn)`) | no two designations with the same English name |
| wings | `UQ_wings_nameEn_lower` (unique on `lower(nameEn)`) | no two wings with the same English name |
| change_requests | `UQ_change_requests_one_pending` (unique on `userId, type` where `status = 'PENDING'`) | one pending request per type per officer |
| meetings | `IDX_meetings_startAt_endAt_status` | overlap search in the conflict engine, date-range lists |
| meeting_participants | `UQ_meeting_participants_meetingId_userId` (unique) | an officer is in a meeting at most once |
| meeting_participants | `IDX_meeting_participants_userId` | "which meetings is this officer in?" |
| meeting_guests | `UQ_meeting_guests_meetingId_email` (unique on `meetingId, lower(email)`) | one guest officer per address per meeting |
| meeting_guests | `UQ_meeting_guests_one_chair` (unique on `meetingId` where `isChair`) | at most one guest chair |
| meeting_guests | `IDX_meeting_guests_meetingId`, `CHK_meeting_guests_email_lowercase` (check) | guests of a meeting; emails stored lowercased |
| meeting_guests | `IDX_meeting_guests_guestContactId` | v1.24: meetings of a guest directory entry (merge moves them) |
| guest_contacts | `UQ_guest_contacts_email` (unique on `lower(email)` where email is not null), `CHK_guest_contacts_email_lowercase`, `IDX_guest_contacts_nameKey` | v1.24: one entry per address; dedupe / search by the normalized name |
| meetings + meeting_guests | `TRG_meeting_single_chair_meetings` / `_guests` (deferred constraint triggers) | a meeting never has an officer chair (`meetings.chairId`) and a guest chair at once |
| meeting_decision_files | `IDX_meeting_decision_files_meetingId` | minutes files "সভা কার্যবিবরণী" of a meeting; status (v1.11) |
| meeting_notice_files | `UQ_meeting_notice_files_meetingId` (unique) | one uploaded notice "সভার নোটিশ" per meeting (v1.13) |
| meeting_attachments | `IDX_meeting_attachments_meetingId` | other attachments "অন্যান্য সংযুক্তি" of a meeting (v1.17) |
| app_settings | `UQ_app_settings_key` (unique) | one row per setting key (v1.21; storage keys v1.23) |
| device_tokens | `UQ_device_tokens_token` (unique), `IDX_device_tokens_userId` | v1.26: a token belongs to one user (moved on re-register); my phones |
| meeting_reminders | `UQ_meeting_reminders_meetingId_kind_startAt` (unique) | v1.26: each reminder is sent at most once (`ON CONFLICT DO NOTHING`) |
| meeting_conflicts | `IDX_meeting_conflicts_higherMeetingId`, `IDX_meeting_conflicts_lowerMeetingId` | conflicts of a meeting (detail page, auto-resolve) |
| meeting_conflicts | `IDX_meeting_conflicts_userId_status` | "my pending conflicts" |
| notifications | `IDX_notifications_userId_readAt` | bell list and unread count |
| refresh_tokens | `UQ_refresh_tokens_tokenHash` (unique), `IDX_refresh_tokens_userId` | find token on refresh; revoke all of a user's tokens |
| password_reset_tokens | `UQ_password_reset_tokens_tokenHash` (unique) | find token on reset |
| email_outbox | `IDX_email_outbox_status_nextAttemptAt` | worker picks due PENDING mail |

## Delete rules

- Users are **never hard-deleted** (deactivated instead). References that must keep history use
  `RESTRICT` (organizer, participant, shared officer, change-request owner, audit actor);
  optional references use `SET NULL` (chair, reviewer, replaced token).
- Data owned by a user goes with the user: additional charges, tokens, notifications (`CASCADE`).
- Data owned by a meeting goes with the meeting: participants, guest officers, conflicts, minutes files, the notice file,
  the other attachments (`CASCADE`; v1.11: the files on disk are removed by the API after a hard delete). The uploader
  of a decision file, a notice or an attachment is `RESTRICT` (users are never hard-deleted).
- A designation or wing cannot be deleted while any user uses it (`RESTRICT`).
- v1.23 (SPEC.md §6.14): the nightly storage cleanup never deletes file rows. It removes the bytes from disk and sets
  `deletedAt` + `deletedReason` (`STORAGE_LIMIT`) on `meeting_notice_files`, `meeting_attachments` and
  `meeting_decision_files` (soft delete); used space = sum of `size` where `deletedAt` IS NULL. The nightly backup
  keeps a removed file 30 more days in its file mirror (`files/_deleted/<date>/`, SPEC.md §14).

## Migrations (in order)

| File | What it does |
|---|---|
| `1794196726794-InitialSchema` | all tables, foreign keys and the first indexes |
| `1794198728541-UserOrgAndMobileAlt` | `users.organization` → `organizationBn` / `organizationEn`; adds `mobileAlt`; designation required except for the SUPER_ADMIN |
| `1794202664020-UniqueDesignationWingNames` | case-insensitive unique English names for designations and wings |
| `1794203794672-ChangeRequestPendingUnique` | at most one PENDING change request per officer and type |
| `1794205166989-MailOutboxAndTokenPurpose` | `password_reset_tokens.purpose`; `email_outbox.text`; `html` nullable (bodies are purged after sending) |
| `1794214531030-MeetingConflictIndexes` | indexes on `meeting_conflicts` |
| `1794300000000-UserPasswordIsDefault` | `users.passwordIsDefault` (default officer password, owner decision 2026-11-09) |
| `1794400000000-NormalizeBanglaNukta` | Bangla nukta letters in the stored form in every text column |
| `1794802927549-MeetingGuests` | `meeting_guests` (guest officers, v1.5) with its unique indexes, email check and the one-chair triggers |
| `1794903513329-MeetingDecisionFiles` | `meeting_decision_files` (meeting minutes "সভা কার্যবিবরণী", v1.11) |
| `1795000000000-MeetingNoticeFiles` | `meeting_notice_files` (uploaded meeting notice, one per meeting, v1.13); minutes `mime` widened to 100 |
| `1795100000000-DesignationOfficeReportScope` | `designations.officeReportScope` (enum `office_report_scope_enum`, default `NONE`, v1.15 office report); backfill: সচিব and মহাপরিচালক → `OFFICE`, পরিচালক → `WING` |
| `1795200000000-StructuredAdditionalCharges` | `user_additional_charges.description` → `note`; `designationId`, `wingId` (RESTRICT), `needsReview`, check "designation unless needs review"; old rows matched safely (whole-word names), the rest need review (v1.16) |
| `1795300000000-MeetingAttachments` | `meeting_attachments` (other attachments "অন্যান্য সংযুক্তি", at most 5 per meeting, v1.17), index on `meetingId` |
| `1795400000000-MeetingMinutesRequired` | `meetings.minutesRequired` boolean NOT NULL DEFAULT true (minutes required yes / no, v1.19); existing meetings true |
| `1795500000000-AppSettings` | `app_settings` key-value table (v1.21 part 2; v1.23 adds the storage keys, no schema change) |
| `1795600000000-FileSoftDelete` | `deletedAt` (timestamptz) + `deletedReason` (varchar 30) on `meeting_decision_files`, `meeting_notice_files`, `meeting_attachments` (soft delete by the storage cleanup, v1.23) |
| `1795700000000-GuestDirectory` | `guest_contacts` (guest directory "অতিথি তালিকা", v1.24); `meeting_guests`: designation and email nullable, + `organization`, `emailFromDirectory`, `guestContactId` (SET NULL); backfill of every existing guest, deduplicated by email, linked. `down` deletes guests without an email |
| `1795800000000-WingAliases` | `wing_aliases` (extra names of a wing for the notice matching, v1.24 part 4): `wingId` (CASCADE, indexed), `name`, unique `nameKey` |
| `1795900000000-PushNotifications` | v1.26 part A: `device_tokens` (user CASCADE, unique token) and `meeting_reminders` (meeting CASCADE, unique meeting + kind + startAt) |

Schema changes are made only through migrations (`synchronize` is always `false`):
`npm run migration:generate -- src/database/migrations/<Name>`, then `npm run migration:run`.
