import { OfficeScopeService } from '../office-scope/office-scope.service';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, EntityManager, In, Repository } from 'typeorm';
import {
  paginated,
  type PaginatedResponseDto,
} from '../../common/dto/paginated-response.dto';
import type { AuthUser } from '../../common/types/auth-user';
import { getDayRange } from '../../common/utils/time';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/enums/audit-action.enum';
import { DecisionStorageService } from '../decisions/decision-storage.service';
import { decisionStatus } from '../decisions/decision-rules';
import { MeetingNoticeFile } from '../notices/entities/meeting-notice-file.entity';
import { noticeMimes } from '../notices/notice-mime';
import { decisionFileFlags } from '../decisions/decision-viewable';
import { noticeDto } from '../notices/notice-view';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../users/enums/user-role.enum';
import {
  ConflictEngineService,
  type LoadedMeeting,
} from './conflict-engine.service';
import type {
  CancelMeetingDto,
  CheckConflictsDto,
  CompleteMeetingDto,
  CreateMeetingDto,
  MeetingGuestInputDto,
  MeetingQueryDto,
  UpdateMeetingDto,
} from './dto/meeting-input.dto';
import type {
  CheckConflictsResponseDto,
  ClashDto,
  MeetingConflictDto,
  MeetingDetailDto,
  MeetingSummaryDto,
  OrganizerDto,
  PersonDto,
} from './dto/meeting-response.dto';
import { MeetingConflict } from './entities/meeting-conflict.entity';
import { MeetingGuest } from './entities/meeting-guest.entity';
import { GuestContactsService } from '../guests/guest-contacts.service';
import { MeetingParticipant } from './entities/meeting-participant.entity';
import { Meeting } from './entities/meeting.entity';
import { ConflictStatus } from './enums/conflict-status.enum';
import { MeetingStatus } from './enums/meeting-status.enum';
import { ParticipantRole } from './enums/participant-role.enum';
import { formatDhakaRange } from './meeting-format';
import {
  MeetingNotifierService,
  type ConflictNoticeMeeting,
  type MeetingChange,
  type MeetingInfo,
} from './meeting-notifier.service';
import {
  blockingRole,
  candidateIsLower,
  conflictNoticeRecipients,
  meetingPeople,
  meetingPriority,
  timeProblems,
  type Clash,
  type TimeProblem,
} from './meeting-rules';
import { MEETING_MESSAGES as MSG } from './meetings.messages';

const TIME_MESSAGES: Record<TimeProblem, string> = {
  endBeforeStart: MSG.endBeforeStart,
  tooLong: MSG.tooLong,
  inPast: MSG.inPast,
};

/** The saved meeting N as one side of a conflict notice (v1.12). */
function noticeSide(
  info: MeetingInfo,
  organizerId: string,
  people: readonly string[],
  priority: number,
): ConflictNoticeMeeting & { priority: number } {
  return {
    id: info.id,
    title: info.title,
    startAt: info.startAt,
    endAt: info.endAt,
    organizerId,
    leadDesignationBn: info.leadDesignationBn,
    peopleIds: new Set(people),
    priority,
  };
}

export function isAdmin(actor: Pick<AuthUser, 'role'>): boolean {
  return actor.role === UserRole.ADMIN || actor.role === UserRole.SUPER_ADMIN;
}

/** The organizer: the person plus their CURRENT wing (v1.9, displayed as the organizer). */
function organizerDto(u: User): OrganizerDto {
  return {
    ...personDto(u),
    wing: u.wing
      ? { id: u.wing.id, nameBn: u.wing.nameBn, nameEn: u.wing.nameEn }
      : null,
  };
}

function personDto(u: User): PersonDto {
  return {
    id: u.id,
    nameBn: u.nameBn,
    nameEn: u.nameEn,
    designation: u.designation
      ? {
          nameBn: u.designation.nameBn,
          nameEn: u.designation.nameEn,
          priority: u.designation.priority,
        }
      : null,
  };
}

/**
 * Meetings (SPEC.md §6.3) with the priority conflict engine (§6.4). Every write runs in ONE
 * transaction: validate → lock the people → check → save → conflicts → notices → audit.
 */
@Injectable()
export class MeetingsService {
  constructor(
    @InjectRepository(Meeting) private readonly meetings: Repository<Meeting>,
    private readonly engine: ConflictEngineService,
    private readonly notifier: MeetingNotifierService,
    private readonly audit: AuditService,
    private readonly dataSource: DataSource,
    /** v1.24: the guest directory "অতিথি তালিকা" (SPEC.md §6.15). */
    private readonly guestDirectory: GuestContactsService,
    /** v1.11: a hard delete also removes the meeting's decision files from disk. */
    @Optional() private readonly decisionFiles?: DecisionStorageService,
    /** v1.15: office report viewers may open meetings in their scope read-only. */
    @Optional() private readonly officeScope?: OfficeScopeService,
  ) {}

  // ================================================================= create

  async create(
    actor: AuthUser,
    dto: CreateMeetingDto,
    ip: string | null,
  ): Promise<MeetingDetailDto> {
    const { startAt, endAt } = this.parseTimes(dto.startAt, dto.endAt, true);

    const id = await this.dataSource.transaction(async (manager) => {
      const organizer = await this.loadOrganizer(manager, actor.id);
      const chairId = dto.chairId ?? null;
      let guests = guestInputs(dto.guests);
      this.assertGuestList(guests, chairId);
      await this.assertGuestsAreNotOfficers(manager, guests);
      // v1.24: every guest goes into the guest directory (found or created) and is linked.
      guests = await this.linkGuests(manager, actor.id, ip, guests, []);
      this.assertGuestList(guests, chairId);
      const memberIds = (dto.participantIds ?? []).filter(
        (p) => p !== actor.id,
      );
      const people = meetingPeople(actor.id, chairId, memberIds);
      const invitees = people.filter((p) => p !== actor.id);
      await this.assertPeopleUsable(manager, invitees);

      // Snapshot (SPEC.md §6.3, v1.5): the internal chair's priority, else the organizer's.
      const organizerPriority = organizer.designation!.priority;
      const priority = await this.priorityFor(
        manager,
        organizerPriority,
        chairId,
      );
      await this.engine.lockPeople(manager, people);
      // SPEC.md §6.4: only the lead rule (organizer or internal chair busy leading another
      // meeting) blocks; everything else is a warning.
      const { warnings, blocking } = await this.engine.evaluate(manager, {
        startAt,
        endAt,
        priority,
        organizerId: actor.id,
        chairId,
        peopleIds: people,
      });
      if (blocking.length > 0)
        throw await this.blockingError(manager, actor, blocking);

      const repo = manager.getRepository(Meeting);
      const meeting = await repo.save(
        repo.create({
          title: dto.title,
          agenda: dto.agenda ?? null,
          startAt,
          endAt,
          room: dto.room,
          onlineLink: dto.onlineLink ?? null,
          organizerId: actor.id,
          chairId,
          priority,
          status: MeetingStatus.SCHEDULED,
          // v1.19: minutes required unless the organizer unticks it.
          minutesRequired: dto.minutesRequired ?? true,
        }),
      );
      await this.writeParticipants(
        manager,
        meeting.id,
        actor.id,
        chairId,
        memberIds,
      );
      await this.writeGuests(manager, meeting.id, guests);

      await this.audit.log(
        {
          actorId: actor.id,
          action: AuditAction.MEETING_CREATE,
          entityType: 'meeting',
          entityId: meeting.id,
          after: {
            title: meeting.title,
            startAt: startAt.toISOString(),
            endAt: endAt.toISOString(),
            priority,
            people,
            guests: guests.map(guestAuditKey).sort(),
            chairGuest: guestAuditChair(guests),
            minutesRequired: meeting.minutesRequired,
          },
          ip,
        },
        manager,
      );
      const chairNotice = !!chairId && chairId !== actor.id;
      if (chairNotice) {
        await this.auditChairPriority(manager, actor, ip, meeting.id, {
          chairId: chairId,
          oldPriority: organizerPriority,
          newPriority: priority,
        });
      }

      const info = await this.meetingInfo(manager, meeting, guests);
      await this.createConflicts(
        manager,
        actor,
        ip,
        noticeSide(info, actor.id, people, priority),
        warnings,
      );
      await this.notifier.invited(manager, info, invitees);
      if (chairNotice)
        await this.notifier.chairAssigned(manager, info, chairId);
      await this.notifier.guests(manager, 'invited', info, guests);
      return meeting.id;
    });

    return this.findOne(actor, id);
  }

  // ================================================================= update

  async update(
    actor: AuthUser,
    id: string,
    dto: UpdateMeetingDto,
    ip: string | null,
  ): Promise<MeetingDetailDto> {
    await this.dataSource.transaction(async (manager) => {
      const meeting = await this.lockMeeting(manager, id);
      const oldPeople = meeting.participants.map((p) => p.userId);
      this.assertCanManage(actor, meeting, oldPeople);
      if (meeting.status !== MeetingStatus.SCHEDULED)
        throw new ConflictException(MSG.notScheduled);
      if (meeting.endAt.getTime() <= Date.now())
        throw new ConflictException(MSG.alreadyEnded);
      // v1.9: a venue is required. A meeting stored without one (created before v1.9) stays
      // readable, but an edit must give it a venue (the DTO already rejects null / "").
      if (dto.room === undefined && !meeting.room?.trim()) {
        throw new BadRequestException(MSG.venueRequired);
      }

      const startAt =
        dto.startAt !== undefined ? new Date(dto.startAt) : meeting.startAt;
      const endAt =
        dto.endAt !== undefined ? new Date(dto.endAt) : meeting.endAt;
      const timeChanged =
        startAt.getTime() !== meeting.startAt.getTime() ||
        endAt.getTime() !== meeting.endAt.getTime();
      if (dto.startAt !== undefined || dto.endAt !== undefined) {
        this.assertTimes(startAt, endAt, timeChanged);
      }

      // Chair: an officer (chairId) OR one guest (guests[].isChair), never both. When only one
      // side is sent and it sets a chair, the stored chair of the other kind is cleared.
      const oldGuests = await manager.getRepository(MeetingGuest).find({
        where: { meetingId: meeting.id },
        order: { createdAt: 'ASC' },
      });
      let chairId = dto.chairId !== undefined ? dto.chairId : meeting.chairId;
      // v1.24: a sent guest keeps its row by id (else by email); a directory email stays hidden.
      let nextGuests =
        dto.guests !== undefined
          ? matchGuests(oldGuests, guestInputs(dto.guests))
          : oldGuests.map(toGuestInput);
      if (chairId && nextGuests.some((g) => g.isChair)) {
        if (dto.chairId !== undefined && dto.guests !== undefined)
          throw new BadRequestException(MSG.oneChair);
        if (dto.chairId !== undefined) {
          nextGuests = nextGuests.map((g) => ({ ...g, isChair: false }));
        } else {
          chairId = null;
        }
      }
      this.assertGuestList(nextGuests, chairId);
      const oldEmails = new Set(oldGuests.map((g) => g.email));
      await this.assertGuestsAreNotOfficers(
        manager,
        nextGuests.filter((g) => !oldEmails.has(g.email)),
      );
      if (dto.guests !== undefined) {
        nextGuests = await this.linkGuests(
          manager,
          actor.id,
          ip,
          nextGuests,
          oldGuests,
        );
        this.assertGuestList(nextGuests, chairId);
      }

      const memberIds = (
        dto.participantIds !== undefined
          ? dto.participantIds
          : meeting.participants
              .filter((p) => p.role === ParticipantRole.MEMBER)
              .map((p) => p.userId)
      ).filter((p) => p !== meeting.organizerId);
      const newPeople = meetingPeople(meeting.organizerId, chairId, memberIds);
      const oldSet = new Set(oldPeople);
      const newSet = new Set(newPeople);
      const added = newPeople.filter((p) => !oldSet.has(p));
      const removed = oldPeople.filter((p) => !newSet.has(p));
      const peopleChanged = added.length > 0 || removed.length > 0;
      const chairChanged = (chairId ?? null) !== (meeting.chairId ?? null);
      await this.assertPeopleUsable(manager, [
        ...added,
        ...(chairChanged && chairId ? [chairId] : []),
      ]);

      // SPEC.md §6.3 (v1.5): the snapshot is taken again only when the internal chair changes.
      const organizer = await this.loadUser(manager, meeting.organizerId);
      const priority = chairChanged
        ? await this.priorityFor(
            manager,
            organizer.designation?.priority ?? meeting.priority,
            chairId,
          )
        : meeting.priority;
      const priorityChanged = priority !== meeting.priority;

      // SPEC.md §6.4: the engine re-runs when the time, the people, the chair or the priority
      // change. v1.13: the lead rule (organizer AND internal chair) blocks when the edit changes
      // the time OR the chair.
      let warnings: Clash<LoadedMeeting>[] = [];
      if (timeChanged || peopleChanged || priorityChanged || chairChanged) {
        await this.engine.lockPeople(manager, [...oldPeople, ...newPeople]);
        const result = await this.engine.evaluate(
          manager,
          {
            id: meeting.id,
            startAt,
            endAt,
            priority,
            organizerId: meeting.organizerId,
            chairId,
            peopleIds: newPeople,
          },
          timeChanged || chairChanged,
        );
        if (result.blocking.length > 0) {
          throw await this.blockingError(manager, actor, result.blocking);
        }
        warnings = result.warnings;
      }

      const before = this.snapshot(meeting, oldPeople, oldGuests);
      const oldInfo = await this.meetingInfo(manager, meeting, oldGuests);
      const changes = this.describeChanges(meeting, {
        title: dto.title ?? meeting.title,
        startAt,
        endAt,
        room: dto.room !== undefined ? dto.room : meeting.room,
        onlineLink:
          dto.onlineLink !== undefined ? dto.onlineLink : meeting.onlineLink,
      });

      await manager.getRepository(Meeting).update(meeting.id, {
        title: dto.title ?? meeting.title,
        agenda: dto.agenda !== undefined ? dto.agenda : meeting.agenda,
        startAt,
        endAt,
        room: dto.room !== undefined ? dto.room : meeting.room,
        onlineLink:
          dto.onlineLink !== undefined ? dto.onlineLink : meeting.onlineLink,
        chairId,
        priority,
        minutesRequired: dto.minutesRequired ?? meeting.minutesRequired,
      });
      if (peopleChanged || chairChanged || dto.participantIds !== undefined) {
        await manager
          .getRepository(MeetingParticipant)
          .delete({ meetingId: meeting.id });
        await this.writeParticipants(
          manager,
          meeting.id,
          meeting.organizerId,
          chairId,
          memberIds,
        );
      }
      const guestDiff = await this.syncGuests(
        manager,
        meeting.id,
        oldGuests,
        nextGuests,
      );

      // Conflicts: drop those that disappeared, add new ones (never duplicates).
      await this.engine.resolveStale(manager, [meeting.id], actor.id, ip);
      const updated = await this.lockMeeting(manager, meeting.id);
      const info = await this.meetingInfo(manager, updated);
      if (warnings.length > 0) {
        await this.createConflicts(
          manager,
          actor,
          ip,
          noticeSide(info, meeting.organizerId, newPeople, priority),
          warnings,
        );
      }

      await this.audit.log(
        {
          actorId: actor.id,
          action: AuditAction.MEETING_UPDATE,
          entityType: 'meeting',
          entityId: meeting.id,
          before,
          after: this.snapshot(updated, newPeople, guestDiff.all),
          ip,
        },
        manager,
      );
      const chairNotice =
        chairChanged && !!chairId && chairId !== meeting.organizerId;
      if (chairNotice) {
        await this.auditChairPriority(manager, actor, ip, meeting.id, {
          chairId: chairId!,
          oldPriority: meeting.priority,
          newPriority: priority,
        });
      }

      const remaining = newPeople.filter(
        (p) => oldSet.has(p) && p !== actor.id,
      );
      await this.notifier.removed(
        manager,
        info,
        removed.filter((p) => p !== actor.id),
      );
      await this.notifier.invited(
        manager,
        info,
        added.filter((p) => p !== actor.id),
      );
      await this.notifier.updated(manager, info, remaining, changes);
      if (chairNotice && chairId !== actor.id)
        await this.notifier.chairAssigned(manager, info, chairId!);

      // Guest officers: mail for removal, invitation and changes they care about.
      const agendaAfter =
        dto.agenda !== undefined ? dto.agenda : meeting.agenda;
      const guestChanges: MeetingChange[] = [
        ...changes,
        ...((agendaAfter ?? null) !== (meeting.agenda ?? null)
          ? [
              {
                label: 'আলোচ্যসূচি',
                before: '',
                after: 'হালনাগাদ করা হয়েছে (নিচে দেখুন)',
              },
            ]
          : []),
        ...(oldInfo.chairLine !== info.chairLine
          ? [
              {
                label: 'সভাপতি',
                before: oldInfo.chairLine ?? '—',
                after: info.chairLine ?? '—',
              },
            ]
          : []),
      ];
      await this.notifier.guests(manager, 'removed', info, guestDiff.removed);
      await this.notifier.guests(manager, 'invited', info, guestDiff.added);
      await this.notifier.guests(manager, 'updated', info, guestDiff.kept, {
        changes: guestChanges,
      });
    });
    return this.findOne(actor, id);
  }

  // ================================================================= cancel / complete / delete

  async cancel(
    actor: AuthUser,
    id: string,
    dto: CancelMeetingDto,
    ip: string | null,
  ): Promise<MeetingDetailDto> {
    await this.dataSource.transaction(async (manager) => {
      const meeting = await this.lockMeeting(manager, id);
      const people = meeting.participants.map((p) => p.userId);
      this.assertCanManage(actor, meeting, people);
      if (meeting.status !== MeetingStatus.SCHEDULED)
        throw new ConflictException(MSG.notScheduled);

      // Same locks as create/update: a parallel create cannot raise a conflict on a meeting
      // that is being cancelled at this very moment.
      await this.engine.lockPeople(manager, people);
      await manager.getRepository(Meeting).update(id, {
        status: MeetingStatus.CANCELLED,
        cancelReason: dto.reason,
        cancelledAt: new Date(),
      });
      await this.engine.resolveStale(manager, [id], actor.id, ip);
      await this.audit.log(
        {
          actorId: actor.id,
          action: AuditAction.MEETING_CANCEL,
          entityType: 'meeting',
          entityId: id,
          before: { status: meeting.status },
          after: { status: MeetingStatus.CANCELLED, reason: dto.reason },
          ip,
        },
        manager,
      );
      const guests = await manager
        .getRepository(MeetingGuest)
        .findBy({ meetingId: id });
      const info = await this.meetingInfo(manager, meeting, guests);
      await this.notifier.cancelled(
        manager,
        info,
        people.filter((p) => p !== actor.id),
        dto.reason,
      );
      await this.notifier.guests(manager, 'cancelled', info, guests, {
        cancelReason: dto.reason,
      });
    });
    return this.findOne(actor, id);
  }

  /** Mark completed with notes/minutes; only after the start. Notes may be updated later. */
  async complete(
    actor: AuthUser,
    id: string,
    dto: CompleteMeetingDto,
    ip: string | null,
  ): Promise<MeetingDetailDto> {
    await this.dataSource.transaction(async (manager) => {
      const meeting = await this.lockMeeting(manager, id);
      this.assertCanManage(
        actor,
        meeting,
        meeting.participants.map((p) => p.userId),
        { allowChair: false },
      );
      if (meeting.status === MeetingStatus.CANCELLED) {
        throw new ConflictException(MSG.cancelledCannotComplete);
      }
      if (Date.now() < meeting.startAt.getTime())
        throw new ConflictException(MSG.notStartedYet);

      await manager.getRepository(Meeting).update(id, {
        status: MeetingStatus.COMPLETED,
        completedAt: meeting.completedAt ?? new Date(),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      });
      await this.engine.resolveStale(manager, [id], actor.id, ip);
      await this.audit.log(
        {
          actorId: actor.id,
          action: AuditAction.MEETING_COMPLETE,
          entityType: 'meeting',
          entityId: id,
          before: { status: meeting.status },
          after: {
            status: MeetingStatus.COMPLETED,
            notesUpdated: dto.notes !== undefined,
          },
          ip,
        },
        manager,
      );
    });
    return this.findOne(actor, id);
  }

  /** ADMIN hard delete; participants and conflicts go with it (CASCADE). */
  async remove(actor: AuthUser, id: string, ip: string | null): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const meeting = await this.lockMeeting(manager, id);
      await this.audit.log(
        {
          actorId: actor.id,
          action: AuditAction.MEETING_DELETE,
          entityType: 'meeting',
          entityId: id,
          before: this.snapshot(
            meeting,
            meeting.participants.map((p) => p.userId),
            await manager.getRepository(MeetingGuest).findBy({ meetingId: id }),
          ),
          ip,
        },
        manager,
      );
      await manager.getRepository(Meeting).delete(id);
    });
    await this.decisionFiles?.removeMeeting(id);
  }

  // ================================================================= dry run

  /** The same engine as create/update, nothing saved (live warning in the form). */
  async checkConflicts(
    actor: AuthUser,
    dto: CheckConflictsDto,
  ): Promise<CheckConflictsResponseDto> {
    const manager = this.dataSource.manager;
    let organizerId = actor.id;
    let existingTimes: { startAt: Date; endAt: Date } | null = null;

    // The dry run describes the whole form: no chairId = no internal chair.
    const chairId = dto.chairId ?? null;
    let organizerPriority: number;
    let storedChair: { chairId: string | null; priority: number } | null = null;
    if (dto.meetingId) {
      const meeting = await this.loadMeeting(manager, dto.meetingId);
      this.assertCanManage(
        actor,
        meeting,
        meeting.participants.map((p) => p.userId),
      );
      organizerId = meeting.organizerId;
      organizerPriority =
        (await this.loadUser(manager, organizerId)).designation?.priority ??
        meeting.priority;
      storedChair = { chairId: meeting.chairId, priority: meeting.priority };
      existingTimes = { startAt: meeting.startAt, endAt: meeting.endAt };
    } else {
      organizerPriority = (await this.loadOrganizer(manager, actor.id))
        .designation!.priority;
    }

    const startAt = new Date(dto.startAt);
    const endAt = new Date(dto.endAt);
    const moved =
      !existingTimes ||
      existingTimes.startAt.getTime() !== startAt.getTime() ||
      existingTimes.endAt.getTime() !== endAt.getTime();
    this.assertTimes(startAt, endAt, moved);

    const memberIds = (dto.participantIds ?? []).filter(
      (p) => p !== organizerId,
    );
    const people = meetingPeople(organizerId, chairId, memberIds);
    await this.assertPeopleUsable(
      manager,
      people.filter((p) => p !== organizerId),
    );
    // Same rule as update: the stored snapshot unless the internal chair changes.
    const priority =
      storedChair && (storedChair.chairId ?? null) === chairId
        ? storedChair.priority
        : await this.priorityFor(manager, organizerPriority, chairId);

    // v1.13: the lead rule applies on create and when the time or the chair changes.
    const chairChanged =
      !storedChair || (storedChair.chairId ?? null) !== chairId;
    const { warnings, blocking } = await this.engine.evaluate(
      manager,
      {
        id: dto.meetingId,
        startAt,
        endAt,
        priority,
        organizerId,
        chairId,
        peopleIds: people,
      },
      moved || chairChanged,
    );
    return {
      allowed: blocking.length === 0,
      blocking: await this.clashDtos(manager, actor, blocking),
      warnings: await this.clashDtos(manager, actor, warnings),
    };
  }

  // ================================================================= reads

  async findOne(actor: AuthUser, id: string): Promise<MeetingDetailDto> {
    const meeting = await this.meetings.findOne({
      where: { id },
      relations: {
        organizer: { designation: true, wing: true },
        chair: { designation: true },
        participants: { user: { designation: true, wing: true } },
        guests: true,
      },
    });
    const people = meeting?.participants.map((p) => p.userId) ?? [];
    // Not one of its people, not an admin and (v1.15) not an office report viewer whose scope
    // covers it → "not found" (existence is not revealed). Report viewers only read.
    if (
      !meeting ||
      !(
        isAdmin(actor) ||
        people.includes(actor.id) ||
        (await this.officeScope?.canViewMeeting(actor, id))
      )
    ) {
      throw new NotFoundException(MSG.notFound);
    }
    meeting.decisionFileCount = await this.dataSource
      .getRepository(Meeting)
      .createQueryBuilder('m')
      .innerJoin('m.decisionFiles', 'f')
      .where('m.id = :id', { id })
      .getCount();
    // v1.13: the uploaded notice "সভার নোটিশ" (SPEC.md §6.8).
    const notice = await this.dataSource
      .getRepository(MeetingNoticeFile)
      .findOne({ where: { meetingId: id }, relations: { uploadedBy: true } });
    meeting.noticeFileCount = notice ? 1 : 0;
    meeting.noticeMime = notice?.mime ?? null;
    // v1.23 (SPEC.md §6.14): files removed by the storage cleanup.
    meeting.noticeRemoved = notice ? Boolean(notice.deletedAt) : false;
    meeting.decisionFilesRemoved = (
      await decisionFileFlags(this.dataSource.manager, [id])
    ).removed.has(id);
    return {
      ...this.summary(meeting, actor),
      notice: notice ? noticeDto(notice, meeting, actor.id) : null,
      agenda: meeting.agenda,
      chair: meeting.chair ? personDto(meeting.chair) : null,
      guests: sortGuests(meeting.guests).map((g) => ({
        id: g.id,
        name: g.name,
        designation: g.designation,
        organization: g.organization,
        // v1.24: an address taken from the guest directory is shown to admins only.
        email: g.emailFromDirectory && !isAdmin(actor) ? null : g.email,
        hasEmail: !!g.email,
        guestContactId: g.guestContactId,
        isChair: g.isChair,
      })),
      participants: meeting.participants
        .map((p) => ({
          ...personDto(p.user),
          role: p.role,
          wing: p.user.wing
            ? {
                id: p.user.wing.id,
                nameBn: p.user.wing.nameBn,
                nameEn: p.user.wing.nameEn,
              }
            : null,
        }))
        .sort(
          (a, b) =>
            roleRank(a.role) - roleRank(b.role) ||
            a.nameEn.localeCompare(b.nameEn),
        ),
      notes: meeting.notes,
      cancelReason: meeting.cancelReason,
      cancelledAt: meeting.cancelledAt,
      completedAt: meeting.completedAt,
      conflicts: await this.conflictsOf(actor, meeting.id),
      createdAt: meeting.createdAt,
      updatedAt: meeting.updatedAt,
    };
  }

  /** My meetings that touch today in Asia/Dhaka, ordered by start. */
  async today(actor: AuthUser, now = new Date()): Promise<MeetingSummaryDto[]> {
    const { start, end } = getDayRange(now);
    const rows = await this.baseQuery(actor, 'mine')
      .andWhere('m.startAt < :end AND m.endAt > :start', { start, end })
      .orderBy('m.startAt', 'ASC')
      .getMany();
    return this.withMyRoles(actor, rows);
  }

  async list(
    actor: AuthUser,
    query: MeetingQueryDto,
  ): Promise<PaginatedResponseDto<MeetingSummaryDto>> {
    if (query.scope === 'all' && !isAdmin(actor))
      throw new ForbiddenException(MSG.scopeAllAdminOnly);
    const qb = this.baseQuery(actor, query.scope === 'all' ? 'all' : 'mine');
    if (query.role === 'organizer')
      qb.andWhere('m.organizerId = :me', { me: actor.id });
    if (query.role === 'participant')
      qb.andWhere('m.organizerId <> :me', { me: actor.id });
    if (query.from)
      qb.andWhere('m.endAt > :from', { from: new Date(query.from) });
    if (query.to) qb.andWhere('m.startAt < :to', { to: new Date(query.to) });
    if (query.status)
      qb.andWhere('m.status = :status', { status: query.status });
    qb.orderBy('m.startAt', 'ASC')
      .addOrderBy('m.id', 'ASC')
      .skip(query.skip)
      .take(query.limit);
    const [rows, total] = await qb.getManyAndCount();
    return paginated(await this.withMyRoles(actor, rows), total, query);
  }

  // ================================================================= helpers: validation

  private parseTimes(start: string, end: string, checkPast: boolean) {
    const startAt = new Date(start);
    const endAt = new Date(end);
    this.assertTimes(startAt, endAt, checkPast);
    return { startAt, endAt };
  }

  private assertTimes(startAt: Date, endAt: Date, checkPast: boolean): void {
    const problems = timeProblems({ startAt, endAt }, new Date(), checkPast);
    if (problems.length > 0)
      throw new BadRequestException(problems.map((p) => TIME_MESSAGES[p]));
  }

  /** The organizer must be a real officer with a designation (no SUPER_ADMIN, no "on behalf"). */
  private async loadOrganizer(
    manager: EntityManager,
    userId: string,
  ): Promise<User> {
    const user = await this.loadUser(manager, userId);
    if (user.role === UserRole.SUPER_ADMIN)
      throw new ForbiddenException(MSG.superAdminOrganize);
    if (!user.designation)
      throw new ForbiddenException(MSG.organizerNoDesignation);
    return user;
  }

  private async loadUser(
    manager: EntityManager,
    userId: string,
  ): Promise<User> {
    return manager.getRepository(User).findOneOrFail({
      where: { id: userId },
      // wing: the organizer is displayed as their current wing in notices (v1.9)
      relations: { designation: true, wing: true },
    });
  }

  /** Invitees must exist, be active and be officers (SUPER_ADMIN cannot be invited). */
  private async assertPeopleUsable(
    manager: EntityManager,
    ids: string[],
  ): Promise<void> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    const users = await manager.getRepository(User).find({
      select: { id: true, isActive: true, role: true, designationId: true },
      where: { id: In(unique) },
    });
    if (users.length !== unique.length || users.some((u) => !u.isActive)) {
      throw new BadRequestException(MSG.peopleInvalid);
    }
    if (
      users.some((u) => u.role === UserRole.SUPER_ADMIN || !u.designationId)
    ) {
      throw new BadRequestException(MSG.superAdminInvite);
    }
  }

  /**
   * People of the meeting or admins see it (else 404). Who may change it (else 403):
   * - edit, cancel and the edit form's conflict check: the organizer, the INTERNAL chair (v1.10)
   *   or an admin (`allowChair`, default);
   * - complete: only the organizer or an admin (`allowChair: false`).
   * A guest chair has no account, so only `meeting.chairId` (an officer) counts.
   */
  private assertCanManage(
    actor: AuthUser,
    meeting: Meeting,
    peopleIds: string[],
    { allowChair = true }: { allowChair?: boolean } = {},
  ): void {
    if (isAdmin(actor)) return;
    if (!peopleIds.includes(actor.id))
      throw new NotFoundException(MSG.notFound);
    if (meeting.organizerId === actor.id) return;
    if (allowChair && meeting.chairId === actor.id) return;
    throw new ForbiddenException(
      allowChair ? MSG.notOrganizerOrChair : MSG.notOrganizer,
    );
  }

  /** Priority for a chair choice (SPEC.md §6.3, v1.5). The chair must already be checked usable. */
  private async priorityFor(
    manager: EntityManager,
    organizerPriority: number,
    chairId: string | null,
  ): Promise<number> {
    const chair = chairId ? await this.loadUser(manager, chairId) : null;
    return meetingPriority(
      organizerPriority,
      chair?.designation ? { priority: chair.designation.priority } : null,
    );
  }

  /**
   * One chair at most: an officer or one guest; one guest per email (case-insensitive). v1.24:
   * guests without an email are not limited; an address that came from the guest directory is
   * never named in the message (officers must not learn it).
   */
  private assertGuestList(
    guests: readonly GuestInput[],
    chairId: string | null,
  ): void {
    const seen = new Set<string>();
    for (const g of guests) {
      if (!g.email) continue;
      if (seen.has(g.email))
        throw new BadRequestException(
          g.emailFromDirectory ||
            guests.some((o) => o.email === g.email && o.emailFromDirectory)
            ? MSG.guestDuplicateContact
            : MSG.guestDuplicateEmail(g.email),
        );
      seen.add(g.email);
    }
    const guestChairs = guests.filter((g) => g.isChair).length;
    if (guestChairs > 1 || (guestChairs === 1 && chairId))
      throw new BadRequestException(MSG.oneChair);
  }

  /** A guest's email must not belong to an account: that officer is chosen from the list. */
  private async assertGuestsAreNotOfficers(
    manager: EntityManager,
    guests: readonly GuestInput[],
  ): Promise<void> {
    // v1.24: only typed addresses (a directory address is checked when an admin stores it).
    const emails = guests
      .filter((g) => !g.emailFromDirectory)
      .map((g) => g.email)
      .filter((e): e is string => !!e);
    if (emails.length === 0) return;
    const user = await manager.getRepository(User).findOne({
      select: {
        id: true,
        nameBn: true,
        loginEmail: true,
        notificationEmail: true,
      },
      where: [{ loginEmail: In(emails) }, { notificationEmail: In(emails) }],
    });
    if (!user) return;
    const email =
      emails.find(
        (e) => e === user.loginEmail || e === user.notificationEmail,
      ) ?? emails[0];
    throw new BadRequestException(MSG.guestIsOfficer(email, user.nameBn));
  }

  private async auditChairPriority(
    manager: EntityManager,
    actor: AuthUser,
    ip: string | null,
    meetingId: string,
    change: { chairId: string; oldPriority: number; newPriority: number },
  ): Promise<void> {
    await this.audit.log(
      {
        actorId: actor.id,
        action: AuditAction.MEETING_CHAIR_PRIORITY_APPLIED,
        entityType: 'meeting',
        entityId: meetingId,
        before: { priority: change.oldPriority },
        after: { chairId: change.chairId, priority: change.newPriority },
        ip,
      },
      manager,
    );
  }

  // ================================================================= helpers: persistence

  private async writeGuests(
    manager: EntityManager,
    meetingId: string,
    guests: readonly GuestInput[],
  ): Promise<void> {
    if (guests.length === 0) return;
    await manager.getRepository(MeetingGuest).insert(
      guests.map((g) => ({
        meetingId,
        name: g.name,
        designation: g.designation,
        organization: g.organization,
        email: g.email,
        emailFromDirectory: g.emailFromDirectory,
        guestContactId: g.guestContactId,
        isChair: g.isChair,
      })),
    );
  }

  /**
   * v1.24 (SPEC.md §6.15): the guest directory step. A new guest is found in or added to the
   * directory (use counted); a kept guest only fills empty fields of its entry. Returns the list
   * with the links, and — only for an entry the user picked without typing an email — the stored
   * address (emailFromDirectory).
   */
  private async linkGuests(
    manager: EntityManager,
    actorId: string,
    ip: string | null,
    guests: GuestInput[],
    before: readonly MeetingGuest[],
  ): Promise<GuestInput[]> {
    const byId = new Map(before.map((g) => [g.id, g]));
    const out: GuestInput[] = [];
    for (const g of guests) {
      const old = g.id ? byId.get(g.id) : undefined;
      const picked =
        !!g.guestContactId &&
        g.guestContactId !== (old?.guestContactId ?? null);
      const link = await this.guestDirectory.recordMeetingGuest(
        manager,
        actorId,
        ip,
        {
          name: g.name,
          designation: g.designation,
          organization: g.organization,
          email: g.emailFromDirectory ? null : g.email,
          guestContactId: g.guestContactId ?? old?.guestContactId ?? null,
        },
        { countUse: !old, useStoredEmail: picked },
      );
      out.push(
        g.emailFromDirectory && !picked
          ? { ...g, guestContactId: link.guestContactId } // keeps its hidden address
          : {
              ...g,
              guestContactId: link.guestContactId,
              email: link.email,
              emailFromDirectory: link.emailFromDirectory,
            },
      );
    }
    return out;
  }

  /**
   * Replace the guest list (v1.24: matched by row id — see matchGuests()): removed rows are
   * deleted, kept rows updated, new rows inserted. `kept` lists the guests whose address did not
   * change; a kept guest with a new address is in `added` (an invitation to that address).
   */
  private async syncGuests(
    manager: EntityManager,
    meetingId: string,
    before: MeetingGuest[],
    next: GuestInput[],
  ): Promise<{
    added: GuestInput[];
    removed: MeetingGuest[];
    kept: GuestInput[];
    all: GuestInput[];
  }> {
    const repo = manager.getRepository(MeetingGuest);
    const beforeById = new Map(before.map((g) => [g.id, g]));
    const nextIds = new Set(next.map((g) => g.id).filter(Boolean));
    const removed = before.filter((g) => !nextIds.has(g.id));
    const fresh = next.filter((g) => !g.id || !beforeById.has(g.id));
    const kept: GuestInput[] = [];
    const readdressed: GuestInput[] = [];
    if (removed.length > 0)
      await repo.delete({ id: In(removed.map((g) => g.id)) });
    // Chair flags first off, so the one-guest-chair index never sees two at once.
    for (const g of next) {
      const old = g.id ? beforeById.get(g.id) : undefined;
      if (old?.isChair && !g.isChair)
        await repo.update(old.id, { isChair: false });
    }
    for (const g of next) {
      const old = g.id ? beforeById.get(g.id) : undefined;
      if (!old) continue;
      if (old.email !== g.email && g.email) readdressed.push(g);
      else kept.push(g);
      const changed =
        old.name !== g.name ||
        old.designation !== g.designation ||
        old.organization !== g.organization ||
        old.email !== g.email ||
        old.emailFromDirectory !== g.emailFromDirectory ||
        old.guestContactId !== g.guestContactId ||
        old.isChair !== g.isChair;
      if (changed)
        await repo.update(old.id, {
          name: g.name,
          designation: g.designation,
          organization: g.organization,
          email: g.email,
          emailFromDirectory: g.emailFromDirectory,
          guestContactId: g.guestContactId,
          isChair: g.isChair,
        });
    }
    await this.writeGuests(manager, meetingId, fresh);
    return { added: [...fresh, ...readdressed], removed, kept, all: next };
  }

  /** Row lock on the meeting (no outer joins under FOR UPDATE), then its participants. */
  private async lockMeeting(
    manager: EntityManager,
    id: string,
  ): Promise<Meeting> {
    const meeting = await manager
      .getRepository(Meeting)
      .createQueryBuilder('m')
      .where('m.id = :id', { id })
      .setLock('pessimistic_write')
      .getOne();
    if (!meeting) throw new NotFoundException(MSG.notFound);
    meeting.participants = await manager
      .getRepository(MeetingParticipant)
      .findBy({ meetingId: id });
    return meeting;
  }

  private async loadMeeting(
    manager: EntityManager,
    id: string,
  ): Promise<Meeting> {
    const meeting = await manager.getRepository(Meeting).findOne({
      where: { id },
      relations: { participants: true },
    });
    if (!meeting) throw new NotFoundException(MSG.notFound);
    return meeting;
  }

  /** Organizer row (ORGANIZER), chair (CHAIR, unless the organizer chairs), members (MEMBER). */
  private async writeParticipants(
    manager: EntityManager,
    meetingId: string,
    organizerId: string,
    chairId: string | null,
    memberIds: string[],
  ): Promise<void> {
    const rows = [
      { meetingId, userId: organizerId, role: ParticipantRole.ORGANIZER },
    ];
    if (chairId && chairId !== organizerId) {
      rows.push({ meetingId, userId: chairId, role: ParticipantRole.CHAIR });
    }
    for (const userId of new Set(memberIds)) {
      if (userId !== organizerId && userId !== chairId) {
        rows.push({ meetingId, userId, role: ParticipantRole.MEMBER });
      }
    }
    await manager.getRepository(MeetingParticipant).insert(rows);
  }

  /**
   * Concurrent-meeting records (SPEC.md §6.4, v1.12): one PENDING row per (meeting pair, shared
   * officer), whatever the priorities; an existing PENDING row for the pair (either
   * orientation) is kept, never duplicated. The smaller priority number is "higher"; on equal
   * priority the existing meeting stays "higher". Newly affected shared officers and the
   * lower meeting's organizer (both organizers on equal priority) get one notice each.
   */
  private async createConflicts(
    manager: EntityManager,
    actor: AuthUser,
    ip: string | null,
    candidate: ConflictNoticeMeeting & { priority: number },
    clashes: Clash<LoadedMeeting>[],
  ): Promise<void> {
    if (clashes.length === 0) return;
    const otherIds = clashes.map((c) => c.meeting.id);
    const existing = await manager.getRepository(MeetingConflict).find({
      select: { higherMeetingId: true, lowerMeetingId: true, userId: true },
      where: [
        {
          higherMeetingId: candidate.id,
          lowerMeetingId: In(otherIds),
          status: ConflictStatus.PENDING,
        },
        {
          lowerMeetingId: candidate.id,
          higherMeetingId: In(otherIds),
          status: ConflictStatus.PENDING,
        },
      ],
    });
    const have = new Set(
      existing.map(
        (c) =>
          `${c.higherMeetingId === candidate.id ? c.lowerMeetingId : c.higherMeetingId}:${c.userId}`,
      ),
    );
    const names = await this.namesOf(
      manager,
      clashes.flatMap((c) => c.sharedPeopleIds),
    );

    for (const clash of clashes) {
      const other = clash.meeting;
      const fresh = clash.sharedPeopleIds.filter(
        (u) => !have.has(`${other.id}:${u}`),
      );
      if (fresh.length === 0) continue;
      const nLower = candidateIsLower(candidate.priority, other.priority);
      const higherMeetingId = nLower ? other.id : candidate.id;
      const lowerMeetingId = nLower ? candidate.id : other.id;
      const result = await manager.getRepository(MeetingConflict).insert(
        fresh.map((userId) => ({
          higherMeetingId,
          lowerMeetingId,
          userId,
          status: ConflictStatus.PENDING,
        })),
      );
      for (const [i, identifier] of result.identifiers.entries()) {
        await this.audit.log(
          {
            actorId: actor.id,
            action: AuditAction.CONFLICT_CREATED,
            entityType: 'meeting_conflict',
            entityId: (identifier as { id: string }).id,
            after: { higherMeetingId, lowerMeetingId, userId: fresh[i] },
            ip,
          },
          manager,
        );
      }

      const otherSide: ConflictNoticeMeeting = {
        id: other.id,
        title: other.title,
        startAt: other.startAt,
        endAt: other.endAt,
        organizerId: other.organizerId,
        leadDesignationBn: other.leadDesignationBn,
        peopleIds: new Set(other.peopleIds),
      };
      const shared = clash.sharedPeopleIds.map((u) => ({
        id: u,
        nameBn: names.get(u)?.bn ?? '—',
      }));
      const recipients = conflictNoticeRecipients({
        candidatePriority: candidate.priority,
        candidateOrganizerId: candidate.organizerId,
        existingPriority: other.priority,
        existingOrganizerId: other.organizerId,
        freshSharedIds: fresh,
      });
      const aboutOther = recipients
        .filter((r) => r.side === 'EXISTING')
        .map((r) => r.userId);
      const aboutCandidate = recipients
        .filter((r) => r.side === 'CANDIDATE')
        .map((r) => r.userId);
      if (aboutOther.length > 0) {
        await this.notifier.conflict(
          manager,
          candidate,
          otherSide,
          shared,
          aboutOther,
        );
      }
      if (aboutCandidate.length > 0) {
        await this.notifier.conflict(
          manager,
          otherSide,
          candidate,
          shared,
          aboutCandidate,
        );
      }
    }
  }

  // ================================================================= helpers: responses

  private async blockingError(
    manager: EntityManager,
    actor: AuthUser,
    blocking: Clash<LoadedMeeting>[],
  ): Promise<ConflictException> {
    return new ConflictException({
      message:
        blockingRole(blocking) === 'ORGANIZER'
          ? MSG.blocking
          : MSG.chairBlocking,
      blocking: await this.clashDtos(manager, actor, blocking),
    });
  }

  /** Titles of other meetings only for their people and admins (privacy, step 8). */
  private async clashDtos(
    manager: EntityManager,
    actor: AuthUser,
    clashes: Clash<LoadedMeeting>[],
  ): Promise<ClashDto[]> {
    const names = await this.namesOf(
      manager,
      clashes.flatMap((c) => c.sharedPeopleIds),
    );
    const canSee = (c: Clash<LoadedMeeting>) =>
      isAdmin(actor) || c.meeting.peopleIds.includes(actor.id);
    return clashes.map((c) => ({
      meetingId: c.meeting.id,
      title: canSee(c) ? c.meeting.title : MSG.hiddenTitle,
      titleHidden: !canSee(c),
      startAt: c.meeting.startAt,
      endAt: c.meeting.endAt,
      priority: c.meeting.priority,
      organizer: {
        name: c.meeting.organizerNameBn,
        nameEn: c.meeting.organizerNameEn,
        designation: c.meeting.organizerDesignationBn,
        designationEn: c.meeting.organizerDesignationEn,
        wing: c.meeting.organizerWingBn,
        wingEn: c.meeting.organizerWingEn,
      },
      blockedBy: c.blockedBy ?? [],
      sharedOfficers: c.sharedPeopleIds.map((id) => ({
        id,
        nameBn: names.get(id)?.bn ?? '—',
        nameEn: names.get(id)?.en ?? '—',
      })),
    }));
  }

  private async namesOf(
    manager: EntityManager,
    ids: string[],
  ): Promise<Map<string, { bn: string; en: string }>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const users = await manager.getRepository(User).find({
      select: { id: true, nameBn: true, nameEn: true },
      where: { id: In(unique) },
    });
    return new Map(users.map((u) => [u.id, { bn: u.nameBn, en: u.nameEn }]));
  }

  /** Everything the notices need, incl. the chair (officer or guest) and the lead designation. */
  private async meetingInfo(
    manager: EntityManager,
    meeting: Meeting,
    guests?: ReadonlyArray<
      Pick<MeetingGuest, 'name' | 'designation' | 'isChair'>
    >,
  ): Promise<MeetingInfo> {
    const organizer = await this.loadUser(manager, meeting.organizerId);
    const chair = meeting.chairId
      ? await this.loadUser(manager, meeting.chairId)
      : null;
    const guestChair = (
      guests ??
      (await manager
        .getRepository(MeetingGuest)
        .findBy({ meetingId: meeting.id }))
    ).find((g) => g.isChair);
    const line = (name: string, designation: string | null | undefined) =>
      designation ? `${name}, ${designation}` : name;
    return {
      id: meeting.id,
      title: meeting.title,
      agenda: meeting.agenda,
      startAt: meeting.startAt,
      endAt: meeting.endAt,
      room: meeting.room,
      onlineLink: meeting.onlineLink,
      organizerNameBn: organizer.nameBn,
      organizerDesignationBn: organizer.designation?.nameBn ?? null,
      organizerWingBn: organizer.wing?.nameBn ?? null,
      chairLine: chair
        ? line(chair.nameBn, chair.designation?.nameBn)
        : guestChair
          ? `${line(guestChair.name, guestChair.designation)} (অতিথি কর্মকর্তা)`
          : null,
      leadDesignationBn:
        chair?.designation?.nameBn ?? organizer.designation?.nameBn ?? null,
    };
  }

  private describeChanges(
    before: Meeting,
    after: {
      title: string;
      startAt: Date;
      endAt: Date;
      room: string | null;
      onlineLink: string | null;
    },
  ): MeetingChange[] {
    const changes: MeetingChange[] = [];
    if (after.title !== before.title) {
      changes.push({
        label: 'শিরোনাম',
        before: before.title,
        after: after.title,
      });
    }
    if (
      after.startAt.getTime() !== before.startAt.getTime() ||
      after.endAt.getTime() !== before.endAt.getTime()
    ) {
      changes.push({
        label: 'সময়',
        before: formatDhakaRange(before.startAt, before.endAt),
        after: formatDhakaRange(after.startAt, after.endAt),
      });
    }
    if ((after.room ?? null) !== (before.room ?? null)) {
      changes.push({
        label: 'স্থান',
        before: before.room ?? '—',
        after: after.room ?? '—',
      });
    }
    if ((after.onlineLink ?? null) !== (before.onlineLink ?? null)) {
      changes.push({
        label: 'Online Link',
        before: before.onlineLink ?? '—',
        after: after.onlineLink ?? '—',
      });
    }
    return changes;
  }

  private snapshot(
    m: Meeting,
    people: string[],
    guests: ReadonlyArray<Pick<MeetingGuest, 'name' | 'email' | 'isChair'>>,
  ): Record<string, unknown> {
    return {
      title: m.title,
      startAt: m.startAt.toISOString(),
      endAt: m.endAt.toISOString(),
      room: m.room,
      onlineLink: m.onlineLink,
      chairId: m.chairId,
      status: m.status,
      people: [...people].sort(),
      priority: m.priority,
      guests: guests.map(guestAuditKey).sort(),
      chairGuest: guestAuditChair(guests),
      // v1.19: audit-logged with every meeting update.
      minutesRequired: m.minutesRequired,
    };
  }

  private baseQuery(actor: AuthUser, scope: 'mine' | 'all') {
    const qb = this.meetings
      .createQueryBuilder('m')
      .leftJoinAndSelect('m.organizer', 'o')
      .leftJoinAndSelect('o.designation', 'od')
      .leftJoinAndSelect('o.wing', 'ow')
      // v1.11: decision status (SPEC.md §6.9) for every listed meeting.
      .loadRelationCountAndMap('m.decisionFileCount', 'm.decisionFiles')
      // v1.13: does it have an uploaded notice (row menu "সভার নোটিশ")?
      .loadRelationCountAndMap('m.noticeFileCount', 'm.noticeFiles');
    if (scope === 'mine') {
      qb.where(
        new Brackets((b) =>
          b.where(
            'EXISTS (SELECT 1 FROM meeting_participants mp WHERE mp."meetingId" = m.id AND mp."userId" = :me)',
            { me: actor.id },
          ),
        ),
      );
    }
    return qb;
  }

  /** Summaries with my role (used by the decisions lists, v1.11). */
  toSummaries(actor: AuthUser, rows: Meeting[]): Promise<MeetingSummaryDto[]> {
    return this.withMyRoles(actor, rows);
  }

  private async withMyRoles(
    actor: AuthUser,
    rows: Meeting[],
  ): Promise<MeetingSummaryDto[]> {
    const mine = rows.length
      ? await this.dataSource.getRepository(MeetingParticipant).find({
          select: { meetingId: true, role: true },
          where: { userId: actor.id, meetingId: In(rows.map((r) => r.id)) },
        })
      : [];
    const roleOf = new Map(mine.map((p) => [p.meetingId, p.role]));
    // v1.17: the notice type decides the row menu label ("নোটিশ দেখুন" / "নোটিশ ডাউনলোড").
    const mimes = await noticeMimes(
      this.dataSource.manager,
      rows.filter((m) => (m.noticeFileCount ?? 0) > 0).map((m) => m.id),
    );
    // v1.17: "কার্যবিবরণী দেখুন" or, for DOCX-only minutes, "কার্যবিবরণী ডাউনলোড".
    const minutesFlags = await decisionFileFlags(
      this.dataSource.manager,
      rows.filter((m) => (m.decisionFileCount ?? 0) > 0).map((m) => m.id),
    );
    return rows.map((m) => ({
      ...this.summary(m, actor),
      noticeMime: mimes.get(m.id)?.mime ?? null,
      noticeRemoved: mimes.get(m.id)?.removed ?? false,
      decisionViewable: minutesFlags.viewable.has(m.id),
      decisionFilesRemoved: minutesFlags.removed.has(m.id),
      myRole: roleOf.get(m.id) ?? null,
    }));
  }

  private summary(m: Meeting, actor: AuthUser): MeetingSummaryDto {
    return {
      id: m.id,
      title: m.title,
      startAt: m.startAt,
      endAt: m.endAt,
      room: m.room,
      onlineLink: m.onlineLink,
      status: m.status,
      priority: m.priority,
      organizer: organizerDto(m.organizer),
      myRole: m.participants?.find((p) => p.userId === actor.id)?.role ?? null,
      decisionFileCount: m.decisionFileCount ?? 0,
      decisionStatus: decisionStatus(m, m.decisionFileCount ?? 0),
      minutesRequired: m.minutesRequired,
      hasNotice: (m.noticeFileCount ?? 0) > 0,
      noticeMime: m.noticeMime ?? null,
      decisionViewable: m.decisionViewable ?? false,
      noticeRemoved: m.noticeRemoved ?? false,
      decisionFilesRemoved: m.decisionFilesRemoved ?? false,
    };
  }

  /** Conflicts in which this meeting is the higher or the lower one. */
  private async conflictsOf(
    actor: AuthUser,
    meetingId: string,
  ): Promise<MeetingConflictDto[]> {
    const rows = await this.dataSource.getRepository(MeetingConflict).find({
      where: [{ higherMeetingId: meetingId }, { lowerMeetingId: meetingId }],
      relations: {
        user: true,
        higherMeeting: { organizer: { designation: true, wing: true } },
        lowerMeeting: { organizer: { designation: true, wing: true } },
      },
      order: { createdAt: 'DESC' },
    });
    const otherIds = rows.map((r) =>
      r.higherMeetingId === meetingId ? r.lowerMeetingId : r.higherMeetingId,
    );
    const visible = await this.visibleMeetingIds(actor, otherIds);
    const withNotice = await noticeMimes(this.dataSource.manager, otherIds);
    return rows.map((r) => {
      const isHigher = r.higherMeetingId === meetingId;
      const other = isHigher ? r.lowerMeeting : r.higherMeeting;
      return {
        id: r.id,
        status: r.status,
        relation: isHigher ? 'HIGHER' : 'LOWER',
        otherMeeting: {
          id: other.id,
          title: visible.has(other.id) ? other.title : MSG.hiddenTitle,
          titleHidden: !visible.has(other.id),
          startAt: other.startAt,
          endAt: other.endAt,
          priority: other.priority,
          status: other.status,
          organizerDesignation: other.organizer.designation?.nameBn ?? null,
          organizerDesignationEn: other.organizer.designation?.nameEn ?? null,
          organizerWing: other.organizer.wing?.nameBn ?? null,
          organizerWingEn: other.organizer.wing?.nameEn ?? null,
          organizedByMe: other.organizerId === actor.id,
          chairedByMe: other.chairId === actor.id,
          hasNotice: withNotice.has(other.id),
          noticeMime: withNotice.get(other.id)?.mime ?? null,
          noticeRemoved: withNotice.get(other.id)?.removed ?? false,
        },
        officer: {
          id: r.user.id,
          nameBn: r.user.nameBn,
          nameEn: r.user.nameEn,
        },
        resolvedAt: r.resolvedAt,
      };
    });
  }

  /** Meeting ids whose title the actor may see (admin: all; otherwise where they are a person). */
  async visibleMeetingIds(
    actor: AuthUser,
    meetingIds: string[],
  ): Promise<Set<string>> {
    const unique = [...new Set(meetingIds)];
    if (isAdmin(actor)) return new Set(unique);
    if (unique.length === 0) return new Set();
    const rows = await this.dataSource.getRepository(MeetingParticipant).find({
      select: { meetingId: true },
      where: { userId: actor.id, meetingId: In(unique) },
    });
    return new Set(rows.map((r) => r.meetingId));
  }
}

function roleRank(role: ParticipantRole): number {
  return role === ParticipantRole.ORGANIZER
    ? 0
    : role === ParticipantRole.CHAIR
      ? 1
      : 2;
}

/** A guest as stored (email lowercased by the DTO, isChair always set). */
interface GuestInput {
  /** v1.24: the existing meeting_guests row this input keeps (update), else undefined. */
  id?: string;
  guestContactId: string | null;
  name: string;
  designation: string | null;
  organization: string | null;
  /** Lower-cased; null = no mails for this guest (v1.24). */
  email: string | null;
  /** The address came from the guest directory (hidden from non-admins). */
  emailFromDirectory: boolean;
  isChair: boolean;
}

function guestInputs(guests: MeetingGuestInputDto[] | undefined): GuestInput[] {
  return (guests ?? []).map((g) => ({
    id: g.id,
    guestContactId: g.guestContactId ?? null,
    name: g.name,
    designation: g.designation ?? null,
    organization: g.organization ?? null,
    email: g.email ? g.email.trim().toLowerCase() : null,
    emailFromDirectory: false,
    isChair: g.isChair === true,
  }));
}

function toGuestInput(g: MeetingGuest): GuestInput {
  return {
    id: g.id,
    guestContactId: g.guestContactId,
    name: g.name,
    designation: g.designation,
    organization: g.organization,
    email: g.email,
    emailFromDirectory: g.emailFromDirectory,
    isChair: g.isChair,
  };
}

/**
 * v1.24: which stored guest each sent guest keeps — its `id` (a row of this meeting), else the
 * same email (older clients). A kept guest whose address came from the directory and who is sent
 * without one (non-admins never see it) keeps that address.
 */
export function matchGuests(
  before: ReadonlyArray<MeetingGuest>,
  next: GuestInput[],
): GuestInput[] {
  const free = new Map(before.map((g) => [g.id, g]));
  const out = next.map((g) => {
    const old = g.id ? free.get(g.id) : undefined;
    if (old) free.delete(old.id);
    return { ...g, id: old?.id };
  });
  return out.map((g) => {
    let old = g.id ? before.find((b) => b.id === g.id) : undefined;
    if (!old && g.email) {
      old = [...free.values()].find((b) => b.email === g.email);
      if (old) free.delete(old.id);
    }
    if (!old) return { ...g, id: undefined };
    const keepHidden =
      old.emailFromDirectory &&
      !g.email &&
      (g.guestContactId ?? old.guestContactId) === old.guestContactId;
    return {
      ...g,
      id: old.id,
      guestContactId: g.guestContactId ?? old.guestContactId,
      ...(keepHidden ? { email: old.email, emailFromDirectory: true } : {}),
    };
  });
}

/** Audit: the email, else the name (v1.24: guests may have no email). */
function guestAuditKey(g: Pick<MeetingGuest, 'name' | 'email'>): string {
  return g.email ?? `name:${g.name}`;
}
function guestAuditChair(
  guests: ReadonlyArray<Pick<MeetingGuest, 'name' | 'email' | 'isChair'>>,
): string | null {
  const chair = guests.find((g) => g.isChair);
  return chair ? guestAuditKey(chair) : null;
}

/** Chair first, then by name. */
function sortGuests(guests: MeetingGuest[] | undefined): MeetingGuest[] {
  return [...(guests ?? [])].sort(
    (a, b) =>
      Number(b.isChair) - Number(a.isChair) ||
      a.name.localeCompare(b.name, 'bn'),
  );
}
