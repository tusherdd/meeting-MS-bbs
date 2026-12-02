import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager, In, IsNull } from 'typeorm';
import {
  paginated,
  type PaginatedResponseDto,
} from '../../common/dto/paginated-response.dto';
import type { AuthUser } from '../../common/types/auth-user';
import { pickChanges } from '../../common/utils/changes';
import { isUniqueViolation } from '../../common/utils/db-errors';
import { escapeLike } from '../../common/utils/sql';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/enums/audit-action.enum';
import { MeetingGuest } from '../meetings/entities/meeting-guest.entity';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../users/enums/user-role.enum';
import type {
  GuestContactDto,
  GuestContactQueryDto,
  GuestSuggestionDto,
  GuestSuggestQueryDto,
  MergeGuestContactsDto,
  UpdateGuestContactDto,
} from './dto/guest-contact.dto';
import { GuestContact } from './entities/guest-contact.entity';
import { cleanGuestEmail, cleanGuestField, guestTextKey } from './guest-keys';
import { GUEST_CONTACT_MESSAGES as MSG } from './guests.messages';

const UNIQUE_EMAIL = 'UQ_guest_contacts_email';
const SUGGEST_LIMIT = 8;
/** One advisory lock for every directory write from meetings (adds are rare; no duplicates). */
const DIRECTORY_LOCK = 'guest_contacts_directory';

/** A guest as a meeting saves it (already validated by the meeting DTO). */
export interface MeetingGuestDetails {
  name: string;
  designation: string | null;
  organization: string | null;
  email: string | null;
  /** The entry to use: picked in the autocomplete / linked by the notice fill, or the stored link. */
  guestContactId?: string | null;
}

/** What the meeting row stores after the directory step. */
export interface DirectoryLink {
  guestContactId: string;
  /** The typed email, else (only for a picked entry) the stored one. */
  email: string | null;
  /** True when the email came from the directory (shown to admins only). */
  emailFromDirectory: boolean;
}

const isAdmin = (actor: Pick<AuthUser, 'role'>) =>
  actor.role === UserRole.ADMIN || actor.role === UserRole.SUPER_ADMIN;

/**
 * The guest directory "অতিথি তালিকা" (v1.24 part 3, SPEC.md §6.15).
 * - recordMeetingGuest(): called inside the meeting transaction whenever a guest is added — finds
 *   the entry (picked id; else same email; else same name key + organization key) or creates it,
 *   fills its empty fields (e.g. an email given later), counts the use.
 * - suggest(): autocomplete for everyone; email and phone only for admins.
 * - list / update / merge / remove: ADMIN and SUPER_ADMIN only (the controller's @Roles), audited.
 * Meetings keep their own copy of the details, so nothing here changes a past meeting.
 */
@Injectable()
export class GuestContactsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  // ============================================================ from meetings

  async recordMeetingGuest(
    manager: EntityManager,
    actorId: string,
    ip: string | null,
    guest: MeetingGuestDetails,
    /**
     * countUse: a guest newly added to the meeting. useStoredEmail: the user picked this entry now
     * (autocomplete / notice fill) — then, without a typed email, the stored one is used.
     */
    opts: { countUse: boolean; useStoredEmail: boolean },
  ): Promise<DirectoryLink> {
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      DIRECTORY_LOCK,
    ]);
    const repo = manager.getRepository(GuestContact);
    const input = {
      name: guest.name,
      designation: cleanGuestField(guest.designation),
      organization: cleanGuestField(guest.organization),
      email: cleanGuestEmail(guest.email),
    };

    const picked = guest.guestContactId
      ? await repo.findOneBy({ id: guest.guestContactId })
      : null;
    let contact = picked ?? (await this.findDuplicate(manager, input));

    if (!contact) {
      contact = await repo.save(
        repo.create({
          ...input,
          phone: null,
          nameKey: guestTextKey(input.name),
          organizationKey: guestTextKey(input.organization),
          createdById: actorId,
          useCount: opts.countUse ? 1 : 0,
          lastUsedAt: opts.countUse ? new Date() : null,
        }),
      );
      await this.audit.log(
        {
          actorId,
          action: AuditAction.GUEST_CONTACT_CREATE,
          entityType: 'guest_contact',
          entityId: contact.id,
          after: { ...input, source: 'meeting' },
          ip,
        },
        manager,
      );
      return {
        guestContactId: contact.id,
        email: input.email,
        emailFromDirectory: false,
      };
    }

    // Fill the entry's empty fields from this meeting (never overwrite what is stored).
    const fill: Partial<GuestContact> = {};
    if (!contact.designation && input.designation)
      fill.designation = input.designation;
    if (!contact.organization && input.organization) {
      fill.organization = input.organization;
      fill.organizationKey = guestTextKey(input.organization);
    }
    if (
      !contact.email &&
      input.email &&
      !(await repo.exist({ where: { email: input.email } }))
    )
      fill.email = input.email;
    if (Object.keys(fill).length > 0) {
      const { organizationKey: _k, ...shown } = fill;
      void _k;
      await this.audit.log(
        {
          actorId,
          action: AuditAction.GUEST_CONTACT_UPDATE,
          entityType: 'guest_contact',
          entityId: contact.id,
          before: Object.fromEntries(Object.keys(shown).map((k) => [k, null])),
          after: { ...shown, source: 'meeting' },
          ip,
        },
        manager,
      );
    }
    await repo.update(contact.id, {
      ...fill,
      ...(opts.countUse
        ? { useCount: contact.useCount + 1, lastUsedAt: new Date() }
        : {}),
    });

    // The stored email is used only for an entry the user picked (never for a name match).
    const fromDirectory =
      !input.email && opts.useStoredEmail && !!picked && !!contact.email;
    return {
      guestContactId: contact.id,
      email: input.email ?? (fromDirectory ? contact.email : null),
      emailFromDirectory: fromDirectory,
    };
  }

  /**
   * Dedupe (SPEC.md §6.15): the same email; else the same name key + organization key (an entry
   * with another email is a different person; without an email in the input any entry fits).
   */
  private async findDuplicate(
    manager: EntityManager,
    input: { name: string; organization: string | null; email: string | null },
  ): Promise<GuestContact | null> {
    const repo = manager.getRepository(GuestContact);
    if (input.email) {
      const byEmail = await repo.findOneBy({ email: input.email });
      if (byEmail) return byEmail;
    }
    // An empty name key (a name of punctuation only) never matches anything.
    const nameKey = guestTextKey(input.name);
    if (nameKey === '') return null;
    return repo.findOne({
      where: {
        nameKey,
        organizationKey: guestTextKey(input.organization),
        ...(input.email ? { email: IsNull() } : {}),
      },
      order: { useCount: 'DESC', createdAt: 'ASC' },
    });
  }

  // ============================================================ autocomplete

  async suggest(
    actor: AuthUser,
    query: GuestSuggestQueryDto,
  ): Promise<GuestSuggestionDto[]> {
    const field = query.field ?? 'name';
    const term = `%${escapeLike(query.q)}%`;
    const qb = this.dataSource
      .getRepository(GuestContact)
      .createQueryBuilder('c')
      .orderBy('c.useCount', 'DESC')
      .addOrderBy('c.name', 'ASC')
      .take(SUGGEST_LIMIT);
    if (field === 'name') {
      qb.where('(c.name ILIKE :term OR c.nameKey ILIKE :key)', {
        term,
        key: `%${escapeLike(guestTextKey(query.q))}%`,
      });
    } else {
      qb.where(`c.${field} ILIKE :term`, { term });
    }
    const rows = await qb.getMany();
    const admin = isAdmin(actor);
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      designation: c.designation,
      organization: c.organization,
      // Never for officers: the directory's addresses and phone numbers stay with the admins.
      ...(admin ? { email: c.email, phone: c.phone } : {}),
    }));
  }

  // ============================================================ admin

  async list(
    query: GuestContactQueryDto,
  ): Promise<PaginatedResponseDto<GuestContactDto>> {
    const qb = this.dataSource
      .getRepository(GuestContact)
      .createQueryBuilder('c')
      .orderBy('c.name', 'ASC')
      .addOrderBy('c.id', 'ASC')
      .skip((query.page - 1) * query.limit)
      .take(query.limit);
    if (query.search) {
      const term = `%${escapeLike(query.search)}%`;
      qb.where(
        '(c.name ILIKE :term OR c.designation ILIKE :term OR c.organization ILIKE :term OR c.email ILIKE :term OR c.phone ILIKE :term OR c.nameKey ILIKE :key)',
        { term, key: `%${escapeLike(guestTextKey(query.search))}%` },
      );
    }
    const [rows, total] = await qb.getManyAndCount();
    return paginated(rows.map(toDto), total, query);
  }

  async findOne(id: string): Promise<GuestContactDto> {
    const row = await this.dataSource
      .getRepository(GuestContact)
      .findOneBy({ id });
    if (!row) throw new NotFoundException(MSG.notFound);
    return toDto(row);
  }

  async update(
    actor: AuthUser,
    id: string,
    dto: UpdateGuestContactDto,
    ip: string | null,
  ): Promise<GuestContactDto> {
    await this.dataSource
      .transaction(async (manager) => {
        const repo = manager.getRepository(GuestContact);
        const current = await repo.findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!current) throw new NotFoundException(MSG.notFound);
        if (dto.email) await this.assertNotOfficerEmail(manager, dto.email);
        const patch: Partial<GuestContact> = {
          name: dto.name,
          designation: dto.designation,
          organization: dto.organization,
          email: dto.email,
          phone: dto.phone,
        };
        const changes = pickChanges(current, patch);
        if (!changes) throw new BadRequestException(MSG.nothingToChange);
        await repo.update(id, {
          ...changes.after,
          ...(dto.name !== undefined
            ? { nameKey: guestTextKey(dto.name) }
            : {}),
          ...(dto.organization !== undefined
            ? { organizationKey: guestTextKey(dto.organization) }
            : {}),
        });
        await this.audit.log(
          {
            actorId: actor.id,
            action: AuditAction.GUEST_CONTACT_UPDATE,
            entityType: 'guest_contact',
            entityId: id,
            before: changes.before,
            after: changes.after,
            ip,
          },
          manager,
        );
      })
      .catch((err: unknown) => {
        if (isUniqueViolation(err, UNIQUE_EMAIL))
          throw new ConflictException(MSG.emailTaken);
        throw err;
      });
    // Past meetings keep their own copy: nothing in meeting_guests changes here.
    return this.findOne(id);
  }

  async merge(
    actor: AuthUser,
    dto: MergeGuestContactsDto,
    ip: string | null,
  ): Promise<GuestContactDto> {
    if (dto.keepId === dto.removeId)
      throw new BadRequestException(MSG.mergeSame);
    await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(GuestContact);
      const rows = await repo.find({
        where: { id: In([dto.keepId, dto.removeId]) },
        lock: { mode: 'pessimistic_write' },
      });
      const keep = rows.find((r) => r.id === dto.keepId);
      const removed = rows.find((r) => r.id === dto.removeId);
      if (!keep || !removed) throw new NotFoundException(MSG.notFound);

      const moved = await manager
        .getRepository(MeetingGuest)
        .update({ guestContactId: removed.id }, { guestContactId: keep.id });
      // The kept entry takes the other's details only where it has none.
      const fill: Partial<GuestContact> = {};
      if (!keep.designation && removed.designation)
        fill.designation = removed.designation;
      if (!keep.organization && removed.organization) {
        fill.organization = removed.organization;
        fill.organizationKey = removed.organizationKey;
      }
      if (!keep.email && removed.email) fill.email = removed.email;
      if (!keep.phone && removed.phone) fill.phone = removed.phone;
      // Delete first: the email may move to the kept entry (unique index).
      await repo.delete(removed.id);
      await repo.update(keep.id, {
        ...fill,
        useCount: keep.useCount + removed.useCount,
        lastUsedAt: latest(keep.lastUsedAt, removed.lastUsedAt),
      });
      await this.audit.log(
        {
          actorId: actor.id,
          action: AuditAction.GUEST_CONTACT_MERGE,
          entityType: 'guest_contact',
          entityId: keep.id,
          before: { removed: details(removed), kept: details(keep) },
          after: {
            removedId: removed.id,
            meetingsMoved: moved.affected ?? 0,
            filled: Object.keys(fill).filter((k) => k !== 'organizationKey'),
          },
          ip,
        },
        manager,
      );
    });
    return this.findOne(dto.keepId);
  }

  async remove(actor: AuthUser, id: string, ip: string | null): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(GuestContact);
      const row = await repo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) throw new NotFoundException(MSG.notFound);
      // meeting_guests.guestContactId → NULL (FK ON DELETE SET NULL); the meetings keep their copy.
      await repo.delete(id);
      await this.audit.log(
        {
          actorId: actor.id,
          action: AuditAction.GUEST_CONTACT_DELETE,
          entityType: 'guest_contact',
          entityId: id,
          before: details(row),
          ip,
        },
        manager,
      );
    });
  }

  /** Like meeting guests: an officer's address is never a guest's. */
  private async assertNotOfficerEmail(
    manager: EntityManager,
    email: string,
  ): Promise<void> {
    const taken = await manager.getRepository(User).exist({
      where: [{ loginEmail: email }, { notificationEmail: email }],
    });
    if (taken) throw new BadRequestException(MSG.emailIsOfficer);
  }
}

function toDto(c: GuestContact): GuestContactDto {
  return {
    id: c.id,
    name: c.name,
    designation: c.designation,
    organization: c.organization,
    email: c.email,
    phone: c.phone,
    useCount: c.useCount,
    lastUsedAt: c.lastUsedAt,
    createdAt: c.createdAt,
  };
}

function details(c: GuestContact) {
  return {
    name: c.name,
    designation: c.designation,
    organization: c.organization,
    email: c.email,
    phone: c.phone,
    useCount: c.useCount,
  };
}

function latest(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}
