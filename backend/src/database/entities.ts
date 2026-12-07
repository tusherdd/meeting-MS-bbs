/**
 * Every TypeORM entity, registered explicitly (no file globs) so the app, the migration CLI
 * and tests always load exactly the same set. Add new entities here.
 */
import { MeetingAttachment } from '../modules/attachments/entities/meeting-attachment.entity';
import { AuditLog } from '../modules/audit/entities/audit-log.entity';
import { PasswordResetToken } from '../modules/auth/entities/password-reset-token.entity';
import { RefreshToken } from '../modules/auth/entities/refresh-token.entity';
import { ChangeRequest } from '../modules/change-requests/entities/change-request.entity';
import { MeetingDecisionFile } from '../modules/decisions/entities/meeting-decision-file.entity';
import { Designation } from '../modules/designations/entities/designation.entity';
import { EmailOutbox } from '../modules/mail/entities/email-outbox.entity';
import { GuestContact } from '../modules/guests/entities/guest-contact.entity';
import { MeetingGuest } from '../modules/meetings/entities/meeting-guest.entity';
import { MeetingConflict } from '../modules/meetings/entities/meeting-conflict.entity';
import { MeetingParticipant } from '../modules/meetings/entities/meeting-participant.entity';
import { MeetingReminder } from '../modules/meetings/entities/meeting-reminder.entity';
import { Meeting } from '../modules/meetings/entities/meeting.entity';
import { MeetingNoticeFile } from '../modules/notices/entities/meeting-notice-file.entity';
import { Notification } from '../modules/notifications/entities/notification.entity';
import { DeviceToken } from '../modules/push/entities/device-token.entity';
import { AppSetting } from '../modules/settings/entities/app-setting.entity';
import { UserAdditionalCharge } from '../modules/users/entities/user-additional-charge.entity';
import { User } from '../modules/users/entities/user.entity';
import { WingAlias } from '../modules/wings/entities/wing-alias.entity';
import { Wing } from '../modules/wings/entities/wing.entity';

export const ENTITIES = [
  Designation,
  Wing,
  WingAlias,
  User,
  UserAdditionalCharge,
  RefreshToken,
  PasswordResetToken,
  ChangeRequest,
  Meeting,
  MeetingParticipant,
  MeetingConflict,
  MeetingGuest,
  MeetingReminder,
  GuestContact,
  MeetingDecisionFile,
  MeetingNoticeFile,
  MeetingAttachment,
  Notification,
  DeviceToken,
  EmailOutbox,
  AuditLog,
  AppSetting,
];
