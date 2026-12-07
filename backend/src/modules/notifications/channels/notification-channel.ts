import type { EntityManager } from 'typeorm';
import type { MailContent } from '../../mail/templates/mail-templates';
import type { NotificationType } from '../enums/notification-type.enum';

export enum ChannelName {
  IN_APP = 'IN_APP',
  EMAIL = 'EMAIL',
  /** v1.26: push to the officer's Android app; added automatically with IN_APP (notify()). */
  PUSH = 'PUSH',
}

/** The person a message is delivered to (loaded once, shared by all channels). */
export interface NotificationRecipient {
  id: string;
  nameBn: string;
  /** Verified address; pending (unverified) addresses are never used. */
  notificationEmail: string;
}

export interface NotificationMessage {
  type: NotificationType;
  title: string;
  body: string;
  /** Frontend path, e.g. /profile/change-requests */
  link?: string | null;
  /**
   * Personalised e-mail for one recipient. Without it, EmailChannel sends the generic
   * notification mail built from title/body/link.
   */
  email?: (recipient: NotificationRecipient) => MailContent;
  /**
   * v1.26: what the phone shows. Without it the push uses `title` and a shortened `body`.
   * `url` defaults to `link`, else /notifications.
   */
  push?: PushContent;
}

/** v1.26 (SPEC.md §6.5): a short Bangla title + body for the phone, and where a tap opens. */
export interface PushContent {
  title?: string;
  body?: string;
  meetingId?: string;
  url?: string;
}

/**
 * A way to deliver notifications (SPEC.md §6.5). New channels (SMS, WhatsApp) implement this
 * and register in NotificationsModule; no business code changes.
 */
export interface NotificationChannel {
  readonly name: ChannelName;
  deliver(
    recipients: NotificationRecipient[],
    message: NotificationMessage,
    manager: EntityManager,
  ): Promise<void>;
}

/** DI token for the list of channels. */
export const NOTIFICATION_CHANNELS = Symbol('NOTIFICATION_CHANNELS');
