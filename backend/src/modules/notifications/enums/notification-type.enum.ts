/** Bell notification types. Stored as varchar; later steps add meeting/conflict types. */
export enum NotificationType {
  // e-mail only (account / security)
  ACCOUNT_CREATED = 'ACCOUNT_CREATED',
  PASSWORD_RESET_LINK = 'PASSWORD_RESET_LINK',
  /** Admin reset the password to the default officer password (2026-11-09). */
  PASSWORD_RESET_BY_ADMIN = 'PASSWORD_RESET_BY_ADMIN',
  NOTIFICATION_EMAIL_CHANGE_REQUESTED = 'NOTIFICATION_EMAIL_CHANGE_REQUESTED',
  // bell + e-mail
  CHANGE_REQUEST_SUBMITTED = 'CHANGE_REQUEST_SUBMITTED',
  CHANGE_REQUEST_APPROVED = 'CHANGE_REQUEST_APPROVED',
  CHANGE_REQUEST_REJECTED = 'CHANGE_REQUEST_REJECTED',
  MEETING_INVITED = 'MEETING_INVITED',
  MEETING_UPDATED = 'MEETING_UPDATED',
  MEETING_REMOVED = 'MEETING_REMOVED',
  MEETING_CANCELLED = 'MEETING_CANCELLED',
  /** Informational since v1.5: a higher meeting overlaps through a shared officer. */
  MEETING_CONFLICT = 'MEETING_CONFLICT',
  /** v1.5: an officer became chair, the meeting took their designation priority. */
  MEETING_CHAIR_ASSIGNED = 'MEETING_CHAIR_ASSIGNED',
  /** v1.23: used storage reached the warning threshold (admins, at most once per day; SPEC.md §6.14). */
  STORAGE_WARNING = 'STORAGE_WARNING',
  /** v1.23: still over the limit after the cleanup (only files of scheduled meetings are left). */
  STORAGE_OVER_LIMIT = 'STORAGE_OVER_LIMIT',
  // bell only
  /** v1.11: a decision file was uploaded (organizer and chair, never the uploader; no e-mail). */
  MEETING_DECISION_UPLOADED = 'MEETING_DECISION_UPLOADED',
  /** v1.26: a day before / within the hour before a SCHEDULED meeting (MeetingReminderService); bell + push, never e-mail. */
  MEETING_REMINDER = 'MEETING_REMINDER',
}
