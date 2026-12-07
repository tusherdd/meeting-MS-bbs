import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { AfterCommit } from '../../push/after-commit';
import { PushService, type PushPayload } from '../../push/push.service';
import {
  ChannelName,
  type NotificationChannel,
  type NotificationMessage,
  type NotificationRecipient,
} from './notification-channel';

const MAX_TITLE = 100;
const MAX_BODY = 240;

function shorten(text: string, max: number): string {
  const flat = text.replace(/[ \t]+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

/** The phone's title, body and data for one message (SPEC.md §6.5, v1.26). */
export function pushPayloadOf(message: NotificationMessage): PushPayload {
  const push = message.push ?? {};
  const data: Record<string, string> = {
    type: message.type,
    url: push.url ?? message.link ?? '/notifications',
  };
  if (push.meetingId) data.meetingId = push.meetingId;
  return {
    title: shorten(push.title ?? message.title, MAX_TITLE),
    body: shorten(push.body ?? message.body, MAX_BODY),
    data,
  };
}

/**
 * v1.26: push to the officers' Android app. Sent in the background only after the caller's
 * transaction commits (AfterCommit), so a rolled-back action reaches no phone and a slow or
 * failing Firebase never blocks or fails the action. Disabled push → nothing happens.
 */
@Injectable()
export class PushChannel implements NotificationChannel {
  readonly name = ChannelName.PUSH;

  constructor(
    private readonly push: PushService,
    private readonly afterCommit: AfterCommit,
  ) {}

  deliver(
    recipients: NotificationRecipient[],
    message: NotificationMessage,
    manager: EntityManager,
  ): Promise<void> {
    if (!this.push.enabled || recipients.length === 0) return Promise.resolve();
    const ids = recipients.map((r) => r.id);
    const payload = pushPayloadOf(message);
    this.afterCommit.run(manager, () => this.push.sendToUsers(ids, payload));
    return Promise.resolve();
  }
}
