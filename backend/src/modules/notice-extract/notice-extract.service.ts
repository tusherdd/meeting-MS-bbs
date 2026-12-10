import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../../common/types/auth-user';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/enums/audit-action.enum';
import {
  DecisionFileError,
  decodeUploadName,
  displayName,
  processDecisionFile,
} from '../decisions/decision-file';
import { DECISION_MESSAGES } from '../decisions/decisions.messages';
import { MEETING_MESSAGES } from '../meetings/meetings.messages';
import { MAX_NOTICE_FILE_BYTES } from '../notices/notice-rules';
import { NOTICE_MESSAGES } from '../notices/notices.messages';
import { UserAdditionalCharge } from '../users/entities/user-additional-charge.entity';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../users/enums/user-role.enum';
import type { NoticeExtractResponseDto } from './dto/notice-extract.dto';
import { NoticeReader, type NoticeReadMeta } from './extractors/notice-reader';
import { GuestContact } from '../guests/entities/guest-contact.entity';
import { WingAlias } from '../wings/entities/wing-alias.entity';
import type { GuestRecord } from './match/guest-matcher';
import { buildExtractResponse } from './match/notice-matching';

/** v1.24: the guest directory entries the notice lines are compared with (most used first). */
const MAX_GUESTS_TO_MATCH = 5000;
import type { OfficerRecord } from './match/officer-matcher';
import { NOTICE_EXTRACT_MESSAGES as MSG } from './notice-extract.messages';

/** What multer hands over (memory storage). */
export interface IncomingExtractFile {
  originalname: string;
  size: number;
  buffer: Buffer;
}

/**
 * "Fill the meeting form from the notice" (v1.21, SPEC.md §6.12): reads an uploaded notice in
 * memory, returns the form fields and the matched officers. Nothing is stored, no meeting is
 * created; the file bytes are dropped when the request ends. The officer list never leaves the
 * server. Audit: NOTICE_EXTRACTED with method / success / duration (+ AI fallback, cache, latency
 * and token counts, v1.21 part 2) only — never the content.
 */
@Injectable()
export class NoticeExtractService {
  private readonly logger = new Logger(NoticeExtractService.name);

  constructor(
    private readonly reader: NoticeReader,
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  async extract(
    actor: AuthUser,
    incoming: IncomingExtractFile | undefined,
    ip: string | null,
  ): Promise<NoticeExtractResponseDto> {
    // Same people as "create meeting": every officer and admin, never the system account.
    if (actor.role === UserRole.SUPER_ADMIN)
      throw new ForbiddenException(MEETING_MESSAGES.superAdminOrganize);
    if (!incoming) throw new BadRequestException(NOTICE_MESSAGES.fileMissing);
    if (
      incoming.size > MAX_NOTICE_FILE_BYTES ||
      incoming.buffer.length > MAX_NOTICE_FILE_BYTES
    )
      throw new PayloadTooLargeException(NOTICE_MESSAGES.tooLarge);

    const shownName = displayName(decodeUploadName(incoming.originalname));
    let file: Awaited<ReturnType<typeof processDecisionFile>>;
    try {
      file = await processDecisionFile(incoming.buffer);
    } catch (err) {
      if (err instanceof DecisionFileError) {
        throw new BadRequestException(
          err.reason === 'type'
            ? DECISION_MESSAGES.badType
            : DECISION_MESSAGES.unreadable(shownName),
        );
      }
      throw err;
    }

    const started = Date.now();
    let meta: NoticeReadMeta | null = null;
    try {
      const result = await this.reader.read({
        type: file.type,
        content: file.content,
        startedAt: started,
      });
      meta = result.meta;
      const response = buildExtractResponse(
        result.extraction,
        await this.loadOfficers(),
        await this.loadGuests(),
        await this.loadWingAliases(),
      );
      await this.logAudit(actor, ip, true, started, meta);
      return response;
    } catch (err) {
      // Never the content or the file name: only the error type.
      this.logger.warn(
        `Notice extraction failed: ${err instanceof Error ? err.name : 'unknown'}`,
      );
      await this.logAudit(actor, ip, false, started, meta).catch(
        () => undefined,
      );
      throw new UnprocessableEntityException(MSG.failed);
    }
  }

  private logAudit(
    actor: AuthUser,
    ip: string | null,
    success: boolean,
    started: number,
    meta: NoticeReadMeta | null,
  ): Promise<void> {
    return this.audit.log({
      actorId: actor.id,
      action: AuditAction.NOTICE_EXTRACTED,
      entityType: 'meeting',
      entityId: null,
      // Counts and flags only (SPEC.md §6.12): never the text, the fields, the file name or the key.
      after: {
        method: meta?.method ?? 'OCR',
        success,
        durationMs: Date.now() - started,
        ...(meta && meta.configuredMethod === 'AI'
          ? {
              configuredMethod: meta.configuredMethod,
              fallback: meta.fallback,
              cached: meta.cached,
              aiLatencyMs: meta.aiLatencyMs,
              inputTokens: meta.inputTokens,
              outputTokens: meta.outputTokens,
              aiError: meta.aiError,
            }
          : {}),
      },
      ip,
    });
  }

  /**
   * v1.24: the guest directory for matching (most used first, capped). Only id, name, designation
   * and organization are read — never email or phone, so they cannot reach the response.
   */
  private async loadGuests(): Promise<GuestRecord[]> {
    const rows = await this.dataSource
      .getRepository(GuestContact)
      .createQueryBuilder('c')
      .select(['c.id', 'c.name', 'c.designation', 'c.organization'])
      .orderBy('c.useCount', 'DESC')
      .addOrderBy('c.id', 'ASC')
      .take(MAX_GUESTS_TO_MATCH)
      .getMany();
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      designation: c.designation,
      organization: c.organization,
    }));
  }

  /** v1.24: extra names of the wings ("অন্য নাম", wings admin page), by wing id. */
  private async loadWingAliases(): Promise<Map<string, string[]>> {
    const rows = await this.dataSource
      .getRepository(WingAlias)
      .find({ select: { wingId: true, name: true } });
    const out = new Map<string, string[]>();
    for (const r of rows)
      out.set(r.wingId, [...(out.get(r.wingId) ?? []), r.name]);
    return out;
  }

  /** Active officers (never the SUPER_ADMIN) with designation, wing, structured charges and (v1.24.1) charge notes. */
  private async loadOfficers(): Promise<OfficerRecord[]> {
    const users = await this.dataSource
      .getRepository(User)
      .createQueryBuilder('u')
      .leftJoin('u.designation', 'd')
      .leftJoin('u.wing', 'w')
      .select(['u.id', 'u.nameBn', 'u.nameEn'])
      .addSelect(['d.id', 'd.nameBn', 'd.nameEn'])
      .addSelect(['w.id', 'w.nameBn', 'w.nameEn'])
      .where('u.isActive = true')
      .andWhere('u.role <> :system', { system: UserRole.SUPER_ADMIN })
      .getMany();
    if (users.length === 0) return [];

    const charges = await this.dataSource
      .getRepository(UserAdditionalCharge)
      .createQueryBuilder('c')
      // v1.24.1: left join — a charge that still needs review (no designation) has a note to match.
      .leftJoin('c.designation', 'cd')
      .leftJoin('c.wing', 'cw')
      .select(['c.id', 'c.userId', 'c.note'])
      .addSelect(['cd.id', 'cd.nameBn', 'cd.nameEn'])
      .addSelect(['cw.id', 'cw.nameBn', 'cw.nameEn'])
      .where('c.userId IN (:...ids)', { ids: users.map((u) => u.id) })
      .getMany();
    const byUser = new Map<string, OfficerRecord['charges'][number][]>();
    const notesByUser = new Map<string, string[]>();
    for (const c of charges) {
      const note = c.note?.trim();
      if (note)
        notesByUser.set(c.userId, [...(notesByUser.get(c.userId) ?? []), note]);
      if (!c.designation) continue;
      const list = byUser.get(c.userId) ?? [];
      list.push({
        designation: ref(c.designation),
        wing: c.wing ? ref(c.wing) : null,
      });
      byUser.set(c.userId, list);
    }

    return users.map((u) => ({
      id: u.id,
      nameBn: u.nameBn,
      nameEn: u.nameEn,
      designation: u.designation ? ref(u.designation) : null,
      wing: u.wing ? ref(u.wing) : null,
      charges: byUser.get(u.id) ?? [],
      chargeNotes: notesByUser.get(u.id) ?? [],
    }));
  }
}

function ref(r: { id: string; nameBn: string; nameEn: string }) {
  return { id: r.id, nameBn: r.nameBn, nameEn: r.nameEn };
}
