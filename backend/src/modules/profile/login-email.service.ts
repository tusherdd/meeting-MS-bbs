import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DateTime } from 'luxon';
import { DataSource, Not, Repository, type EntityManager } from 'typeorm';
import type { AuthUser } from '../../common/types/auth-user';
import { isUniqueViolation } from '../../common/utils/db-errors';
import { verifyPassword } from '../../common/utils/password';
import { DHAKA_TZ } from '../../common/utils/time';
import { generateSecureToken, sha256Hex } from '../../common/utils/token';
import { EnvVars } from '../../config/env.validation';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/enums/audit-action.enum';
import { MailService } from '../mail/mail.service';
import {
  loginEmailChangedNoticeMail,
  loginEmailVerifyMail,
} from '../mail/templates/mail-templates';
import { formatDhakaTime } from '../meetings/meeting-format';
import { User } from '../users/entities/user.entity';
import type { ChangeLoginEmailDto } from './dto/profile.dto';
import { LOGIN_EMAIL_TOKEN_TTL_HOURS } from './profile.constants';
import { PROFILE_MESSAGES } from './profile.messages';

const LOGIN_EMAIL_INDEX = 'UQ_users_loginEmail';

/**
 * Self-service login email change (v1.26 part C, SPEC.md §6.2) — no admin approval:
 * current password → verification link (single use, 24 h, only its SHA-256 stored) to the NEW
 * address → on click the login email changes, the OLD address gets a notice, audit entry.
 * Sessions stay valid (they are bound to the user id, not to the email).
 */
@Injectable()
export class LoginEmailService {
  private readonly frontendUrl: string;

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly dataSource: DataSource,
    config: ConfigService<EnvVars, true>,
  ) {
    this.frontendUrl = config
      .get('FRONTEND_URL', { infer: true })
      .replace(/\/+$/, '');
  }

  /** Checks password + new address, stores it as pending and mails the link to it. */
  async request(
    actor: AuthUser,
    dto: ChangeLoginEmailDto,
    ip: string | null,
  ): Promise<void> {
    const user = await this.users.findOne({
      where: { id: actor.id },
      select: {
        id: true,
        loginEmail: true,
        nameBn: true,
        passwordHash: true,
        pendingLoginEmail: true,
      },
    });
    if (!user) throw new UnauthorizedException();

    if (!(await safeVerify(user.passwordHash, dto.currentPassword))) {
      throw new BadRequestException(PROFILE_MESSAGES.wrongCurrentPassword);
    }
    // The DTO lowercases; stored login emails are lowercase (DB check), so `=` is case-insensitive.
    const newEmail = dto.newEmail;
    if (newEmail === user.loginEmail) {
      throw new BadRequestException(PROFILE_MESSAGES.sameLoginEmail);
    }
    await this.assertFree(this.users, newEmail, user.id);

    await this.dataSource.transaction(async (manager) => {
      // A new request replaces an earlier pending one (its link stops working).
      await this.sendLink(manager, user, newEmail);
      await this.audit.log(
        {
          actorId: user.id,
          action: AuditAction.LOGIN_EMAIL_CHANGE_REQUEST,
          entityType: 'user',
          entityId: user.id,
          before: { loginEmail: user.loginEmail },
          after: { pendingLoginEmail: newEmail },
          ip,
        },
        manager,
      );
    });
  }

  /** "আবার পাঠান": a fresh link (new token, new 24 h) to the pending address. */
  async resend(actor: AuthUser, ip: string | null): Promise<void> {
    const user = await this.loadPending(actor.id);
    await this.assertFree(this.users, user.pendingLoginEmail!, user.id);
    await this.dataSource.transaction(async (manager) => {
      await this.sendLink(manager, user, user.pendingLoginEmail!);
      await this.audit.log(
        {
          actorId: user.id,
          action: AuditAction.LOGIN_EMAIL_CHANGE_RESEND,
          entityType: 'user',
          entityId: user.id,
          after: { pendingLoginEmail: user.pendingLoginEmail },
          ip,
        },
        manager,
      );
    });
  }

  /** "বাতিল": forget the pending address; its link stops working. */
  async cancel(actor: AuthUser, ip: string | null): Promise<void> {
    const user = await this.loadPending(actor.id);
    await this.dataSource.transaction(async (manager) => {
      await manager.getRepository(User).update(user.id, CLEARED);
      await this.audit.log(
        {
          actorId: user.id,
          action: AuditAction.LOGIN_EMAIL_CHANGE_CANCEL,
          entityType: 'user',
          entityId: user.id,
          before: { pendingLoginEmail: user.pendingLoginEmail },
          ip,
        },
        manager,
      );
    });
  }

  /**
   * The link was clicked (public route). The row is locked by token hash + expiry, so a link
   * works exactly once even if clicked twice at the same moment; the unique index on loginEmail
   * stops a race with another account taking the same address.
   */
  async verify(rawToken: string, ip: string | null): Promise<void> {
    const tokenHash = sha256Hex(rawToken);
    const changed = await this.dataSource
      .transaction(async (manager) => {
        const repo = manager.getRepository(User);
        const user = await repo
          .createQueryBuilder('u')
          .select(['u.id', 'u.loginEmail', 'u.pendingLoginEmail', 'u.nameBn'])
          .where('u.loginEmailTokenHash = :tokenHash', { tokenHash })
          .andWhere('u.loginEmailTokenExpiresAt > now()')
          .andWhere('u.pendingLoginEmail IS NOT NULL')
          .setLock('pessimistic_write')
          .getOne();
        if (!user?.pendingLoginEmail) return false;

        const oldEmail = user.loginEmail;
        const newEmail = user.pendingLoginEmail;
        await this.assertFree(repo, newEmail, user.id);
        await repo.update(user.id, { loginEmail: newEmail, ...CLEARED });

        // Notice to the OLD address (the new one just proved it works).
        await this.mail.enqueue(
          {
            to: oldEmail,
            ...loginEmailChangedNoticeMail({
              nameBn: user.nameBn,
              newEmail,
              changedAt: formatChangedAt(new Date()),
            }),
          },
          manager,
        );
        await this.audit.log(
          {
            actorId: user.id,
            action: AuditAction.LOGIN_EMAIL_CHANGED,
            entityType: 'user',
            entityId: user.id,
            before: { loginEmail: oldEmail },
            after: { loginEmail: newEmail },
            ip,
          },
          manager,
        );
        return true;
      })
      .catch((err: unknown) => {
        if (isUniqueViolation(err, LOGIN_EMAIL_INDEX)) {
          throw new ConflictException(PROFILE_MESSAGES.loginEmailTaken);
        }
        throw err;
      });
    if (!changed)
      throw new BadRequestException(PROFILE_MESSAGES.invalidVerifyToken);
  }

  // ---------------------------------------------------------------- helpers

  private async sendLink(
    manager: EntityManager,
    user: Pick<User, 'id' | 'nameBn'>,
    newEmail: string,
  ): Promise<void> {
    const rawToken = generateSecureToken();
    await manager.getRepository(User).update(user.id, {
      pendingLoginEmail: newEmail,
      loginEmailTokenHash: sha256Hex(rawToken),
      loginEmailTokenExpiresAt: new Date(
        Date.now() + LOGIN_EMAIL_TOKEN_TTL_HOURS * 3_600_000,
      ),
    });
    // The new address is not verified yet, so the mail goes to it directly (not via notify).
    await this.mail.enqueue(
      {
        to: newEmail,
        ...loginEmailVerifyMail({
          nameBn: user.nameBn,
          link: `${this.frontendUrl}/verify-login-email?token=${encodeURIComponent(rawToken)}`,
          validHours: LOGIN_EMAIL_TOKEN_TTL_HOURS,
        }),
      },
      manager,
    );
  }

  private async loadPending(userId: string): Promise<User> {
    const user = await this.users.findOne({
      where: { id: userId },
      select: { id: true, nameBn: true, pendingLoginEmail: true },
    });
    if (!user) throw new UnauthorizedException();
    if (!user.pendingLoginEmail) {
      throw new BadRequestException(PROFILE_MESSAGES.noPendingLoginEmail);
    }
    return user;
  }

  private async assertFree(
    repo: Repository<User>,
    email: string,
    exceptId: string,
  ): Promise<void> {
    if (
      await repo.exists({ where: { loginEmail: email, id: Not(exceptId) } })
    ) {
      throw new ConflictException(PROFILE_MESSAGES.loginEmailTaken);
    }
  }
}

/** What a finished, cancelled or overridden (admin edit) change leaves behind. */
export const CLEARED = {
  pendingLoginEmail: null,
  loginEmailTokenHash: null,
  loginEmailTokenExpiresAt: null,
} as const satisfies Partial<User>;

/** "৭ ডিসেম্বর ২০২৬, বিকাল ৩:০৫" (Asia/Dhaka, Bangla digits). */
function formatChangedAt(date: Date): string {
  const day = DateTime.fromJSDate(date, { zone: DHAKA_TZ })
    .setLocale('bn')
    .toFormat('d MMMM yyyy');
  return `${day}, ${formatDhakaTime(date)}`;
}

/** argon2.verify throws on a malformed hash; treat that as "wrong password". */
async function safeVerify(hash: string, password: string): Promise<boolean> {
  try {
    return await verifyPassword(hash, password);
  } catch {
    return false;
  }
}
