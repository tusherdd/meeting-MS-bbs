import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { DataSource, In } from 'typeorm';
import { ScheduledJob } from '../../common/scheduling/scheduled-job';
import { DHAKA_TZ, toDhakaDateString } from '../../common/utils/time';
import { EnvVars } from '../../config/env.validation';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/enums/audit-action.enum';
import {
  DecisionStorageService,
  type FileArea,
} from '../decisions/decision-storage.service';
import { NotificationType } from '../notifications/enums/notification-type.enum';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { SETTING_KEYS } from '../settings/settings.types';
import { User } from '../users/entities/user.entity';
import { UserRole } from '../users/enums/user-role.enum';
import type { StoragePreviewDto, StorageUsageDto } from './dto/storage.dto';
import {
  CLEANABLE_MEETING_STATUSES,
  DELETED_REASON_STORAGE_LIMIT,
  limitBytes,
  mayNotifyToday,
  planCleanup,
  reachedWarning,
  usedPercent,
  type CleanupCandidate,
  type CleanupPlan,
  type StoredFileKind,
} from './storage-rules';
import {
  storageOverLimitNotice,
  storageWarningNotice,
} from './storage.messages';

/** Table and disk area of each kind (constants, never user input). */
const KIND_TABLE: Record<StoredFileKind, string> = {
  NOTICE: 'meeting_notice_files',
  ATTACHMENT: 'meeting_attachments',
  MINUTES: 'meeting_decision_files',
};
const KIND_AREA: Record<StoredFileKind, FileArea> = {
  NOTICE: 'notices',
  ATTACHMENT: 'attachments',
  MINUTES: 'decisions',
};

/** pg advisory lock key of the cleanup: never two runs at once, also across app instances. */
const CLEANUP_LOCK_KEY = 1_795_600_001;

export interface CleanupResult {
  /** false when another run held the lock (nothing was done). */
  ran: boolean;
  removed: number;
  bytesFreed: number;
  usedBefore: number;
  usedAfter: number;
  stillOverLimit: boolean;
}

/**
 * v1.23 part 1 (SPEC.md §6.14): storage limit for meeting files (notice, other attachments,
 * minutes; not profile photos).
 * - Used space = sum of `size` of the rows that are not soft-deleted.
 * - Nightly at 02:00 Asia/Dhaka (SCHEDULER_ENABLED): when used > limit and cleanup is ON, the
 *   oldest files of COMPLETED / CANCELLED meetings are removed from disk and their rows marked
 *   (`deletedAt`, `deletedReason` STORAGE_LIMIT) until used <= limit. Audit: one entry per file and
 *   one summary per run. Still over the limit → bell + mail to the admins (once per day).
 * - Warning (hourly and after the cleanup): used >= threshold → bell + mail to every active
 *   ADMIN / SUPER_ADMIN, at most once per Dhaka day.
 * - Uploads are never blocked by the limit.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly cleanupJob = new ScheduledJob(
    'Storage cleanup',
    this.logger,
  );
  private readonly warningJob = new ScheduledJob(
    'Storage warning',
    this.logger,
  );

  constructor(
    private readonly dataSource: DataSource,
    private readonly settings: SettingsService,
    private readonly files: DecisionStorageService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService<EnvVars, true>,
  ) {}

  // ---------------------------------------------------------------- scheduler

  @Cron('0 2 * * *', { name: 'storage-cleanup', timeZone: DHAKA_TZ })
  async nightly(): Promise<void> {
    if (!this.config.get('SCHEDULER_ENABLED', { infer: true })) return;
    await this.cleanupJob.run(async () => {
      const result = await this.runCleanup();
      if (result.removed > 0)
        this.logger.log(
          `Storage cleanup removed ${result.removed} file(s), ${result.bytesFreed} bytes`,
        );
      await this.checkWarning();
    });
  }

  @Cron('30 * * * *', { name: 'storage-warning' })
  async hourly(): Promise<void> {
    if (!this.config.get('SCHEDULER_ENABLED', { infer: true })) return;
    await this.warningJob.run(() => this.checkWarning());
  }

  // ---------------------------------------------------------------- reads

  /** Used bytes and number of stored (not soft-deleted) meeting files. */
  async usedSpace(): Promise<{ bytes: number; count: number }> {
    const rows = await this.dataSource.query<
      Array<{ bytes: string; count: string }>
    >(
      `SELECT COALESCE(SUM(size), 0)::bigint AS bytes, COUNT(*)::bigint AS count FROM (
         SELECT size FROM meeting_notice_files WHERE "deletedAt" IS NULL
         UNION ALL SELECT size FROM meeting_attachments WHERE "deletedAt" IS NULL
         UNION ALL SELECT size FROM meeting_decision_files WHERE "deletedAt" IS NULL
       ) f`,
    );
    return {
      bytes: Number(rows[0]?.bytes ?? 0),
      count: Number(rows[0]?.count ?? 0),
    };
  }

  /** Stored files of COMPLETED / CANCELLED meetings, oldest upload first. */
  async candidates(): Promise<CleanupCandidate[]> {
    const rows = await this.dataSource.query<
      Array<
        Omit<CleanupCandidate, 'uploadedAt'> & { uploadedAt: Date | string }
      >
    >(
      `SELECT f.id, f.kind, f."meetingId", m.status AS "meetingStatus", f."storedName", f.size,
              f."createdAt" AS "uploadedAt"
         FROM (
           SELECT id, 'NOTICE' AS kind, "meetingId", "storedName", size, "createdAt"
             FROM meeting_notice_files WHERE "deletedAt" IS NULL
           UNION ALL
           SELECT id, 'ATTACHMENT' AS kind, "meetingId", "storedName", size, "createdAt"
             FROM meeting_attachments WHERE "deletedAt" IS NULL
           UNION ALL
           SELECT id, 'MINUTES' AS kind, "meetingId", "storedName", size, "createdAt"
             FROM meeting_decision_files WHERE "deletedAt" IS NULL
         ) f
         JOIN meetings m ON m.id = f."meetingId"
        WHERE m.status = ANY($1)
        ORDER BY f."createdAt" ASC, f.id ASC`,
      [[...CLEANABLE_MEETING_STATUSES]],
    );
    return rows.map((r) => ({
      ...r,
      size: Number(r.size),
      uploadedAt: new Date(r.uploadedAt),
    }));
  }

  async usage(): Promise<StorageUsageDto> {
    const [settings, used] = await Promise.all([
      this.settings.storageSettings(),
      this.usedSpace(),
    ]);
    const limit = limitBytes(settings.limitGb);
    return {
      usedBytes: used.bytes,
      limitBytes: limit,
      fileCount: used.count,
      usedPercent: usedPercent(used.bytes, limit),
      warningPercent: settings.warningPercent,
      cleanupEnabled: settings.cleanupEnabled,
    };
  }

  private async plan(): Promise<{
    plan: CleanupPlan;
    used: number;
    limit: number;
    enabled: boolean;
  }> {
    const settings = await this.settings.storageSettings();
    const limit = limitBytes(settings.limitGb);
    const used = (await this.usedSpace()).bytes;
    const candidates =
      settings.cleanupEnabled && used > limit ? await this.candidates() : [];
    return {
      plan: planCleanup(candidates, used, limit, settings.cleanupEnabled),
      used,
      limit,
      enabled: settings.cleanupEnabled,
    };
  }

  /** What the next run WOULD remove (nothing is deleted). */
  async preview(): Promise<StoragePreviewDto> {
    const { plan, used, limit, enabled } = await this.plan();
    return {
      cleanupEnabled: enabled,
      usedBytes: used,
      limitBytes: limit,
      fileCount: plan.selected.length,
      bytes: plan.bytesFreed,
      usedAfterBytes: plan.usedAfter,
      stillOverLimit: plan.stillOverLimit,
    };
  }

  // ---------------------------------------------------------------- cleanup

  /** One cleanup run under a pg advisory lock (a second run at the same time does nothing). */
  async runCleanup(now = new Date()): Promise<CleanupResult> {
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    try {
      const lock = (await runner.query(
        'SELECT pg_try_advisory_lock($1) AS locked',
        [CLEANUP_LOCK_KEY],
      )) as Array<{ locked: boolean }>;
      if (!lock[0]?.locked) {
        return {
          ran: false,
          removed: 0,
          bytesFreed: 0,
          usedBefore: 0,
          usedAfter: 0,
          stillOverLimit: false,
        };
      }
      try {
        return await this.cleanup(now);
      } finally {
        await runner.query('SELECT pg_advisory_unlock($1)', [CLEANUP_LOCK_KEY]);
      }
    } finally {
      await runner.release();
    }
  }

  /** The cleanup itself (call through runCleanup; public for unit tests). */
  async cleanup(now = new Date()): Promise<CleanupResult> {
    const { plan, used, limit, enabled } = await this.plan();
    if (!enabled || used <= limit) {
      return {
        ran: true,
        removed: 0,
        bytesFreed: 0,
        usedBefore: used,
        usedAfter: used,
        stillOverLimit: used > limit,
      };
    }

    let removed = 0;
    let bytesFreed = 0;
    for (const file of plan.selected) {
      // Disk first (only inside the storage folders; a missing file is fine), then the row.
      const result = await this.files.removeChecked(
        file.meetingId,
        file.storedName,
        KIND_AREA[file.kind],
      );
      if (result === 'unsafe' || result === 'failed') {
        this.logger.warn(
          `Storage cleanup skipped a ${file.kind} file (${result})`,
        );
        continue;
      }
      if (!(await this.markDeleted(file, now))) continue; // row changed meanwhile
      removed += 1;
      bytesFreed += file.size;
      await this.audit.log({
        actorId: null,
        action: AuditAction.STORAGE_FILE_REMOVED,
        entityType: 'meeting',
        entityId: file.meetingId,
        before: {
          fileId: file.id,
          kind: file.kind,
          size: file.size,
          uploadedAt: file.uploadedAt.toISOString(),
          missingOnDisk: result === 'missing',
        },
        after: { reason: DELETED_REASON_STORAGE_LIMIT },
      });
    }

    const usedAfter = used - bytesFreed;
    const stillOverLimit = usedAfter > limit;
    await this.audit.log({
      actorId: null,
      action: AuditAction.STORAGE_CLEANUP_RUN,
      entityType: 'storage',
      entityId: null,
      after: {
        count: removed,
        bytesFreed,
        usedBefore: used,
        usedAfter,
        limitBytes: limit,
        stillOverLimit,
      },
    });
    if (stillOverLimit) await this.notifyOverLimit(usedAfter, limit, now);
    return {
      ran: true,
      removed,
      bytesFreed,
      usedBefore: used,
      usedAfter,
      stillOverLimit,
    };
  }

  /** Marks one row soft-deleted; false when it was removed or marked meanwhile. */
  async markDeleted(file: CleanupCandidate, now: Date): Promise<boolean> {
    const result = await this.dataSource.query<
      [Array<{ id: string }>, number] | Array<{ id: string }>
    >(
      `UPDATE ${KIND_TABLE[file.kind]}
          SET "deletedAt" = $1, "deletedReason" = $2, "updatedAt" = now()
        WHERE id = $3 AND "deletedAt" IS NULL
      RETURNING id`,
      [now, DELETED_REASON_STORAGE_LIMIT, file.id],
    );
    // The pg driver returns [rows, count] for UPDATE ... RETURNING (same handling as the meeting scheduler).
    const rows = (Array.isArray(result[0]) ? result[0] : result) as Array<{
      id: string;
    }>;
    return rows.length > 0;
  }

  // ---------------------------------------------------------------- notifications

  private async adminIds(): Promise<string[]> {
    const admins = await this.dataSource.getRepository(User).find({
      select: { id: true },
      where: {
        role: In([UserRole.ADMIN, UserRole.SUPER_ADMIN]),
        isActive: true,
      },
    });
    return admins.map((a) => a.id);
  }

  /** used >= threshold → bell + mail to the admins, at most once per Dhaka day. */
  async checkWarning(now = new Date()): Promise<boolean> {
    const usage = await this.usage();
    if (
      !reachedWarning(usage.usedBytes, usage.limitBytes, usage.warningPercent)
    )
      return false;
    const today = toDhakaDateString(now);
    const last = await this.settings.marker(SETTING_KEYS.storageWarningSentOn);
    if (!mayNotifyToday(last, today)) return false;
    await this.settings.setMarker(SETTING_KEYS.storageWarningSentOn, today);
    await this.notifications.notify(await this.adminIds(), {
      type: NotificationType.STORAGE_WARNING,
      ...storageWarningNotice(
        usage.usedBytes,
        usage.limitBytes,
        usage.usedPercent,
      ),
    });
    return true;
  }

  private async notifyOverLimit(
    used: number,
    limit: number,
    now: Date,
  ): Promise<void> {
    const today = toDhakaDateString(now);
    const last = await this.settings.marker(
      SETTING_KEYS.storageOverLimitSentOn,
    );
    if (!mayNotifyToday(last, today)) return;
    await this.settings.setMarker(SETTING_KEYS.storageOverLimitSentOn, today);
    await this.notifications.notify(await this.adminIds(), {
      type: NotificationType.STORAGE_OVER_LIMIT,
      ...storageOverLimitNotice(used, limit),
    });
  }
}
