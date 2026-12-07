import { BadRequestException, ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  QueryFailedError,
  type DataSource,
  type EntityManager,
  type Repository,
} from 'typeorm';
import type { AuthUser } from '../../common/types/auth-user';
import { verifyPassword } from '../../common/utils/password';
import { sha256Hex } from '../../common/utils/token';
import type { EnvVars } from '../../config/env.validation';
import type { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/enums/audit-action.enum';
import type { MailService } from '../mail/mail.service';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../users/enums/user-role.enum';
import { LoginEmailService } from './login-email.service';
import { PROFILE_MESSAGES } from './profile.messages';

// No argon2 work in unit tests: the password check is a mock.
jest.mock('../../common/utils/password', () => ({
  verifyPassword: jest.fn(),
}));
const passwordOk = verifyPassword as jest.MockedFunction<typeof verifyPassword>;

const me: AuthUser = {
  id: 'u1',
  role: UserRole.OFFICER,
  mustChangePassword: false,
};

function stored(overrides: Partial<User> = {}): User {
  return Object.assign(new User(), {
    id: 'u1',
    loginEmail: 'old.login@example.test',
    nameBn: 'অফিসার',
    passwordHash: 'hash',
    pendingLoginEmail: null,
    ...overrides,
  });
}

function setup() {
  const verifyQuery = {
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    setLock: jest.fn().mockReturnThis(),
    getOne: jest
      .fn()
      .mockResolvedValue(
        stored({ pendingLoginEmail: 'new.login@example.test' }),
      ),
  };
  const txUsers = {
    update: jest.fn(),
    exists: jest.fn().mockResolvedValue(false),
    createQueryBuilder: jest.fn(() => verifyQuery),
  };
  const manager = { getRepository: jest.fn(() => txUsers) };
  const dataSource = {
    transaction: jest.fn((cb: (m: EntityManager) => unknown) =>
      Promise.resolve().then(() => cb(manager as unknown as EntityManager)),
    ),
  };
  const users = {
    findOne: jest.fn().mockResolvedValue(stored()),
    exists: jest.fn().mockResolvedValue(false),
  };
  const audit = { log: jest.fn() };
  const mail = { enqueue: jest.fn() };
  const env: Partial<EnvVars> = { FRONTEND_URL: 'http://localhost:3000/' };
  const service = new LoginEmailService(
    users as unknown as Repository<User>,
    audit as unknown as AuditService,
    mail as unknown as MailService,
    dataSource as unknown as DataSource,
    { get: (k: keyof EnvVars) => env[k] } as unknown as ConfigService<
      EnvVars,
      true
    >,
  );
  return { service, users, txUsers, verifyQuery, audit, mail };
}

const mailTo = (mail: { enqueue: jest.Mock }) =>
  (
    mail.enqueue.mock.calls as Array<
      [{ to: string; subject: string; html: string }]
    >
  ).map(([m]) => m);

beforeEach(() => passwordOk.mockResolvedValue(true));

describe('LoginEmailService.request', () => {
  it('stores the new address as pending with a hashed 24 h token and mails the link to it', async () => {
    const { service, txUsers, mail, audit } = setup();
    const before = Date.now();
    await service.request(
      me,
      { newEmail: 'new.login@example.test', currentPassword: 'x' },
      '127.0.0.1',
    );

    const [id, patch] = txUsers.update.mock.calls[0] as [
      string,
      Pick<
        User,
        'pendingLoginEmail' | 'loginEmailTokenHash' | 'loginEmailTokenExpiresAt'
      >,
    ];
    expect(id).toBe('u1');
    expect(patch.pendingLoginEmail).toBe('new.login@example.test');
    expect(patch).not.toHaveProperty('loginEmail'); // not changed before the click
    const ttl = patch.loginEmailTokenExpiresAt!.getTime() - before;
    expect(ttl).toBeGreaterThanOrEqual(24 * 3_600_000 - 1000);
    expect(ttl).toBeLessThanOrEqual(24 * 3_600_000 + 1000);

    const [verifyMail] = mailTo(mail);
    expect(verifyMail.to).toBe('new.login@example.test');
    const token = decodeURIComponent(
      /verify-login-email\?token=([^"&\s]+)/.exec(verifyMail.html)![1],
    );
    expect(verifyMail.html).toContain(
      'http://localhost:3000/verify-login-email?token=',
    );
    // Only the hash is stored, never the raw token.
    expect(patch.loginEmailTokenHash).toBe(sha256Hex(token));
    expect(patch.loginEmailTokenHash).not.toBe(token);

    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.LOGIN_EMAIL_CHANGE_REQUEST,
        before: { loginEmail: 'old.login@example.test' },
        after: { pendingLoginEmail: 'new.login@example.test' },
      }),
      expect.anything(),
    );
  });

  it('wrong current password → 400, nothing stored or mailed', async () => {
    const { service, txUsers, mail } = setup();
    passwordOk.mockResolvedValue(false);
    await expect(
      service.request(
        me,
        { newEmail: 'new.login@example.test', currentPassword: 'bad' },
        null,
      ),
    ).rejects.toThrow(
      new BadRequestException(PROFILE_MESSAGES.wrongCurrentPassword),
    );
    expect(txUsers.update).not.toHaveBeenCalled();
    expect(mail.enqueue).not.toHaveBeenCalled();
  });

  it('a malformed password hash counts as a wrong password', async () => {
    const { service } = setup();
    passwordOk.mockRejectedValue(new Error('bad hash'));
    await expect(
      service.request(
        me,
        { newEmail: 'new.login@example.test', currentPassword: 'x' },
        null,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('the same address as now → 400; an address another account uses → 409', async () => {
    const { service, users, mail } = setup();
    await expect(
      service.request(
        me,
        // The DTO lowercases, so "OLD.Login@..." arrives as the current address.
        { newEmail: 'old.login@example.test', currentPassword: 'x' },
        null,
      ),
    ).rejects.toThrow(new BadRequestException(PROFILE_MESSAGES.sameLoginEmail));

    users.exists.mockResolvedValue(true);
    await expect(
      service.request(
        me,
        { newEmail: 'taken@example.test', currentPassword: 'x' },
        null,
      ),
    ).rejects.toThrow(new ConflictException(PROFILE_MESSAGES.loginEmailTaken));
    expect(mail.enqueue).not.toHaveBeenCalled();
  });
});

describe('LoginEmailService.resend / cancel', () => {
  it('resend: a fresh token for the pending address', async () => {
    const { service, users, txUsers, mail, audit } = setup();
    users.findOne.mockResolvedValue(
      stored({ pendingLoginEmail: 'new.login@example.test' }),
    );
    await service.resend(me, null);
    expect(txUsers.update).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ pendingLoginEmail: 'new.login@example.test' }),
    );
    expect(mailTo(mail)[0].to).toBe('new.login@example.test');
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.LOGIN_EMAIL_CHANGE_RESEND,
      }),
      expect.anything(),
    );
  });

  it('cancel: clears the pending address and its token', async () => {
    const { service, users, txUsers, mail, audit } = setup();
    users.findOne.mockResolvedValue(
      stored({ pendingLoginEmail: 'new.login@example.test' }),
    );
    await service.cancel(me, null);
    expect(txUsers.update).toHaveBeenCalledWith('u1', {
      pendingLoginEmail: null,
      loginEmailTokenHash: null,
      loginEmailTokenExpiresAt: null,
    });
    expect(mail.enqueue).not.toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.LOGIN_EMAIL_CHANGE_CANCEL,
      }),
      expect.anything(),
    );
  });

  it('nothing pending → 400 for resend and cancel', async () => {
    const { service } = setup();
    await expect(service.resend(me, null)).rejects.toThrow(
      new BadRequestException(PROFILE_MESSAGES.noPendingLoginEmail),
    );
    await expect(service.cancel(me, null)).rejects.toThrow(
      new BadRequestException(PROFILE_MESSAGES.noPendingLoginEmail),
    );
  });
});

describe('LoginEmailService.verify', () => {
  it('changes the login email, clears the token, mails the OLD address (new one masked), audits', async () => {
    const { service, txUsers, verifyQuery, mail, audit } = setup();
    await service.verify('raw-token-from-the-link', '127.0.0.1');

    expect(verifyQuery.where).toHaveBeenCalledWith(
      'u.loginEmailTokenHash = :tokenHash',
      { tokenHash: sha256Hex('raw-token-from-the-link') },
    );
    expect(verifyQuery.setLock).toHaveBeenCalledWith('pessimistic_write');
    expect(txUsers.update).toHaveBeenCalledWith('u1', {
      loginEmail: 'new.login@example.test',
      pendingLoginEmail: null,
      loginEmailTokenHash: null,
      loginEmailTokenExpiresAt: null,
    });

    const [notice] = mailTo(mail);
    expect(notice.to).toBe('old.login@example.test');
    expect(notice.subject).toBe('আপনার লগইন ইমেইল পরিবর্তন করা হয়েছে');
    expect(notice.html).toContain('Login Email পরিবর্তন করা হয়েছে');
    expect(notice.html).toContain('ne***@example.test');
    expect(notice.html).not.toContain('new.login@example.test');

    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.LOGIN_EMAIL_CHANGED,
        before: { loginEmail: 'old.login@example.test' },
        after: { loginEmail: 'new.login@example.test' },
      }),
      expect.anything(),
    );
  });

  it('invalid, used or expired token → 400, nothing changes', async () => {
    const { service, txUsers, verifyQuery, mail } = setup();
    verifyQuery.getOne.mockResolvedValue(null);
    await expect(service.verify('used-token', null)).rejects.toThrow(
      new BadRequestException(PROFILE_MESSAGES.invalidVerifyToken),
    );
    expect(verifyQuery.andWhere).toHaveBeenCalledWith(
      'u.loginEmailTokenExpiresAt > now()',
    );
    expect(txUsers.update).not.toHaveBeenCalled();
    expect(mail.enqueue).not.toHaveBeenCalled();
  });

  it('the address was taken meanwhile (pre-check or unique index) → 409', async () => {
    const { service, txUsers } = setup();
    txUsers.exists.mockResolvedValue(true);
    await expect(service.verify('t', null)).rejects.toThrow(
      new ConflictException(PROFILE_MESSAGES.loginEmailTaken),
    );

    txUsers.exists.mockResolvedValue(false);
    txUsers.update.mockRejectedValue(
      new QueryFailedError(
        'UPDATE',
        [],
        Object.assign(new Error('dup'), {
          code: '23505',
          constraint: 'UQ_users_loginEmail',
        }),
      ),
    );
    await expect(service.verify('t', null)).rejects.toThrow(
      new ConflictException(PROFILE_MESSAGES.loginEmailTaken),
    );
  });
});
