import type { EntityManager } from 'typeorm';
import type { AfterCommit } from '../../push/after-commit';
import type { PushService } from '../../push/push.service';
import { NotificationType } from '../enums/notification-type.enum';
import { PushChannel, pushPayloadOf } from './push.channel';

const recipients = [
  { id: 'u1', nameBn: 'রহিম', notificationEmail: 'r@x.test' },
  { id: 'u2', nameBn: 'করিম', notificationEmail: 'k@x.test' },
];

describe('pushPayloadOf (v1.26)', () => {
  it('uses the push text, meetingId and the link as url', () => {
    expect(
      pushPayloadOf({
        type: NotificationType.MEETING_INVITED,
        title: 'সভার আমন্ত্রণ: বাজেট',
        body: 'long bell text',
        link: '/meetings/m1',
        push: {
          title: 'সভার আমন্ত্রণ',
          body: 'বাজেট\nসময়\nস্থান: ১০১',
          meetingId: 'm1',
        },
      }),
    ).toEqual({
      title: 'সভার আমন্ত্রণ',
      body: 'বাজেট\nসময়\nস্থান: ১০১',
      data: { type: 'MEETING_INVITED', url: '/meetings/m1', meetingId: 'm1' },
    });
  });

  it('without push text: bell title + shortened body; no link → /notifications', () => {
    const payload = pushPayloadOf({
      type: NotificationType.CHANGE_REQUEST_APPROVED,
      title: 'অনুমোদিত',
      body: 'ক'.repeat(500),
      link: null,
    });
    expect(payload.title).toBe('অনুমোদিত');
    expect(payload.body.length).toBeLessThanOrEqual(240);
    expect(payload.body.endsWith('…')).toBe(true);
    expect(payload.data).toEqual({
      type: 'CHANGE_REQUEST_APPROVED',
      url: '/notifications',
    });
  });
});

describe('PushChannel (v1.26)', () => {
  function setup(enabled: boolean) {
    const push = {
      enabled,
      sendToUsers: jest.fn().mockResolvedValue({ devices: 0, sent: 0 }),
    };
    const afterCommit = { run: jest.fn() };
    const channel = new PushChannel(
      push as unknown as PushService,
      afterCommit as unknown as AfterCommit,
    );
    return { channel, push, afterCommit };
  }
  const message = {
    type: NotificationType.MEETING_CANCELLED,
    title: 'সভা বাতিল: x',
    body: 'b',
    link: '/meetings/m1',
  };
  const manager = {} as EntityManager;

  it("hands the send to AfterCommit with the caller's manager (never sends inline)", async () => {
    const { channel, push, afterCommit } = setup(true);
    await channel.deliver(recipients, message, manager);
    expect(push.sendToUsers).not.toHaveBeenCalled();
    const [usedManager, task] = afterCommit.run.mock.calls[0] as [
      EntityManager,
      () => Promise<unknown>,
    ];
    expect(usedManager).toBe(manager);
    await task();
    expect(push.sendToUsers).toHaveBeenCalledWith(
      ['u1', 'u2'],
      expect.objectContaining({ title: 'সভা বাতিল: x' }),
    );
  });

  it('push disabled or nobody → nothing queued', async () => {
    const off = setup(false);
    await off.channel.deliver(recipients, message, manager);
    expect(off.afterCommit.run).not.toHaveBeenCalled();
    const on = setup(true);
    await on.channel.deliver([], message, manager);
    expect(on.afterCommit.run).not.toHaveBeenCalled();
  });
});
