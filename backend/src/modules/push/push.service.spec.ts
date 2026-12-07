import {
  BadGatewayException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { DeviceToken } from './entities/device-token.entity';
import type { PushSender } from './firebase-sender';
import { PUSH_BATCH_SIZE, PushService } from './push.service';

function setup(sender: PushSender | null, tokens: string[] = []) {
  const repo = {
    upsert: jest.fn(),
    find: jest.fn().mockResolvedValue(tokens.map((token) => ({ token }))),
    delete: jest.fn(),
    countBy: jest.fn().mockResolvedValue(tokens.length),
  };
  const service = new PushService(
    repo as unknown as Repository<DeviceToken>,
    sender,
  );
  return { service, repo };
}

function fakeSender(
  impl?: (tokens: string[]) => {
    successCount: number;
    invalidTokens: string[];
  },
) {
  const send = jest.fn(({ tokens }: { tokens: string[] }) =>
    Promise.resolve({
      failureCount: 0,
      ...(impl
        ? impl(tokens)
        : { successCount: tokens.length, invalidTokens: [] }),
    }),
  );
  return { send, close: jest.fn().mockResolvedValue(undefined) };
}

const payload = { title: 'T', body: 'B', data: { type: 'X', url: '/x' } };

describe('PushService (v1.26)', () => {
  it('register: upsert on the token (moves it to this user), refreshes lastSeenAt', async () => {
    const { service, repo } = setup(fakeSender());
    repo.find.mockResolvedValueOnce([]);
    await service.register('u1', {
      token: 'tok-aaaaaaaaaaaaaaaaaaaa',
      platform: 'android',
      appVersion: '1.0.2',
    });
    const [values, options] = repo.upsert.mock.calls[0] as [
      Record<string, unknown>,
      { conflictPaths: string[] },
    ];
    expect(values).toMatchObject({
      userId: 'u1',
      token: 'tok-aaaaaaaaaaaaaaaaaaaa',
      platform: 'android',
      appVersion: '1.0.2',
    });
    expect(values.lastSeenAt).toBeInstanceOf(Date);
    expect(options.conflictPaths).toEqual(['token']);
    expect(repo.delete).not.toHaveBeenCalled();
  });

  it('register: phones beyond the limit (least recently seen) are removed', async () => {
    const { service, repo } = setup(fakeSender());
    repo.find.mockResolvedValueOnce([{ id: 'old1' }, { id: 'old2' }]);
    await service.register('u1', {
      token: 'tok-bbbbbbbbbbbbbbbbbbbb',
      platform: 'android',
    });
    expect(repo.delete).toHaveBeenCalledTimes(1);
  });

  it('unregister deletes only my own token', async () => {
    const { service, repo } = setup(null);
    await service.unregister('u1', 'tok');
    expect(repo.delete).toHaveBeenCalledWith({ userId: 'u1', token: 'tok' });
  });

  it('disabled → sends nothing and does not even read tokens', async () => {
    const { service, repo } = setup(null, ['a']);
    expect(service.enabled).toBe(false);
    expect(await service.sendToUsers(['u1'], payload)).toEqual({
      devices: 0,
      sent: 0,
    });
    expect(repo.find).not.toHaveBeenCalled();
  });

  it('batches by 500 and deletes the tokens Firebase called invalid', async () => {
    const tokens = Array.from(
      { length: PUSH_BATCH_SIZE + 2 },
      (_, i) => `t${i}`,
    );
    const sender = fakeSender((batch) => ({
      successCount: batch.length - (batch.includes('t3') ? 1 : 0),
      invalidTokens: batch.includes('t3') ? ['t3'] : [],
    }));
    const { service, repo } = setup(sender, tokens);
    const result = await service.sendToUsers(['u1', 'u2', 'u1'], payload);
    expect(sender.send).toHaveBeenCalledTimes(2);
    expect(sender.send.mock.calls[0][0].tokens).toHaveLength(500);
    expect(sender.send.mock.calls[1][0].tokens).toEqual(['t500', 't501']);
    expect(result).toEqual({ devices: 502, sent: 501 });
    expect(repo.delete).toHaveBeenCalledTimes(1);
  });

  it('a failing Firebase call never throws', async () => {
    const sender = {
      send: jest.fn().mockRejectedValue(new Error('network down')),
      close: jest.fn(),
    };
    const { service } = setup(sender, ['a', 'b']);
    await expect(service.sendToUsers(['u1'], payload)).resolves.toEqual({
      devices: 2,
      sent: 0,
    });
  });

  it('sendTest: disabled → 503, no phone → 404, nothing accepted → 502, else counts', async () => {
    await expect(
      setup(null, ['a']).service.sendTest('u1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(
      setup(fakeSender(), []).service.sendTest('u1'),
    ).rejects.toBeInstanceOf(NotFoundException);
    const refusing = fakeSender(() => ({ successCount: 0, invalidTokens: [] }));
    await expect(
      setup(refusing, ['a']).service.sendTest('u1'),
    ).rejects.toBeInstanceOf(BadGatewayException);
    const ok = fakeSender();
    await expect(setup(ok, ['a', 'b']).service.sendTest('u1')).resolves.toEqual(
      {
        devices: 2,
        sent: 2,
      },
    );
    expect(ok.send.mock.calls[0][0]).toMatchObject({
      title: 'পরীক্ষামূলক বিজ্ঞপ্তি',
    });
  });
});
