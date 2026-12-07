import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Mapped to test/mocks/firebase-admin.ts (package.json "jest".moduleNameMapper): no real Firebase.
import { initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { createFirebaseSender, readServiceAccount } from './firebase-sender';

const ACCOUNT = {
  type: 'service_account',
  project_id: 'bbs-test',
  client_email: 'push@bbs-test.iam.gserviceaccount.test',
  private_key: 'PRIVATE-KEY-MARKER',
};

function logger() {
  return { log: jest.fn<void, [string]>(), warn: jest.fn<void, [string]>() };
}

/** Everything the logger received, as one string. */
function logged(l: ReturnType<typeof logger>): string {
  return JSON.stringify([...l.log.mock.calls, ...l.warn.mock.calls]);
}

describe('createFirebaseSender (v1.26)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bbs-push-'));
    jest.clearAllMocks();
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('unset → disabled with one warning', () => {
    const l = logger();
    expect(createFirebaseSender(undefined, l)).toBeNull();
    expect(l.warn).toHaveBeenCalledTimes(1);
    expect(l.warn.mock.calls[0][0]).toContain(
      'FIREBASE_SERVICE_ACCOUNT_FILE is not set',
    );
    expect(initializeApp).not.toHaveBeenCalled();
  });

  it('relative path, missing file, bad JSON, wrong fields → disabled, content never logged', () => {
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, '{"private_key": "PRIVATE-KEY-MARKER" oops');
    const wrong = join(dir, 'wrong.json');
    writeFileSync(wrong, JSON.stringify({ private_key: 'PRIVATE-KEY-MARKER' }));
    for (const file of [
      'keys/firebase.json',
      join(dir, 'missing.json'),
      bad,
      wrong,
    ]) {
      const l = logger();
      expect(createFirebaseSender(file, l)).toBeNull();
      expect(l.warn).toHaveBeenCalledTimes(1);
      expect(logged(l)).not.toContain('PRIVATE-KEY-MARKER');
    }
    expect(initializeApp).not.toHaveBeenCalled();
  });

  it('reports why without the content', () => {
    expect(readServiceAccount('relative.json')).toEqual({
      problem: 'is not an absolute path',
    });
    expect(readServiceAccount(join(dir, 'none.json'))).toEqual({
      problem: 'cannot be read (ENOENT)',
    });
  });

  it('valid file (also with a BOM) → enabled; sends high priority on channel "meetings"', async () => {
    const file = join(dir, 'firebase-admin.json');
    writeFileSync(file, `\uFEFF${JSON.stringify(ACCOUNT)}`);
    const sendEachForMulticast = jest.fn().mockResolvedValue({
      successCount: 1,
      failureCount: 2,
      responses: [
        { success: true },
        {
          success: false,
          error: { code: 'messaging/registration-token-not-registered' },
        },
        { success: false, error: { code: 'messaging/internal-error' } },
      ],
    });
    (getMessaging as jest.Mock).mockReturnValueOnce({ sendEachForMulticast });
    const l = logger();
    const sender = createFirebaseSender(file, l);
    expect(sender).not.toBeNull();
    expect(l.warn).not.toHaveBeenCalled();
    expect(logged(l)).not.toContain('PRIVATE-KEY-MARKER');

    const result = await sender!.send({
      tokens: ['t-ok', 't-dead', 't-busy'],
      title: 'সভার আমন্ত্রণ',
      body: 'x',
      data: { type: 'MEETING_INVITED', url: '/meetings/1', meetingId: '1' },
    });
    expect(sendEachForMulticast).toHaveBeenCalledWith({
      tokens: ['t-ok', 't-dead', 't-busy'],
      notification: { title: 'সভার আমন্ত্রণ', body: 'x' },
      data: { type: 'MEETING_INVITED', url: '/meetings/1', meetingId: '1' },
      android: { priority: 'high', notification: { channelId: 'meetings' } },
    });
    // Only "not registered / invalid" tokens are dead; a temporary error is not.
    expect(result).toEqual({
      successCount: 1,
      failureCount: 2,
      invalidTokens: ['t-dead'],
    });
  });

  it('Firebase refusing the credential → disabled with a generic warning', () => {
    const file = join(dir, 'firebase-admin.json');
    writeFileSync(file, JSON.stringify(ACCOUNT));
    (initializeApp as jest.Mock).mockImplementationOnce(() => {
      throw new Error('Failed to parse private key: PRIVATE-KEY-MARKER');
    });
    const l = logger();
    expect(createFirebaseSender(file, l)).toBeNull();
    expect(l.warn).toHaveBeenCalledTimes(1);
    expect(logged(l)).not.toContain('PRIVATE-KEY-MARKER');
  });
});
