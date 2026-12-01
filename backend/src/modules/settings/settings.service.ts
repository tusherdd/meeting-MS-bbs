import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { AuthUser } from '../../common/types/auth-user';
import type { EnvVars } from '../../config/env.validation';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/enums/audit-action.enum';
import type {
  AppSettingsDto,
  UpdateAppSettingsDto,
} from './dto/app-settings.dto';
import { AppSetting } from './entities/app-setting.entity';
import { SETTINGS_MESSAGES } from './settings.messages';
import {
  isNoticeExtractionMethod,
  parseBoolSetting,
  parseIntSetting,
  SETTING_DEFAULTS,
  SETTING_KEYS,
  STORAGE_LIMIT_GB_MAX,
  STORAGE_LIMIT_GB_MIN,
  STORAGE_WARNING_PERCENT_MAX,
  STORAGE_WARNING_PERCENT_MIN,
  type NoticeExtractionMethod,
} from './settings.types';

/** v1.23 (SPEC.md §6.14): the three storage settings, already parsed (defaults applied). */
export interface StorageSettings {
  limitGb: number;
  warningPercent: number;
  cleanupEnabled: boolean;
}

type SettingKey = (typeof SETTING_KEYS)[keyof typeof SETTING_KEYS];

/**
 * App-wide settings (v1.21 part 2, SPEC.md §6.13). Read on every use (a few indexed rows; no cache,
 * so a change applies at once). Changes are audited (SETTING_CHANGED: key, old and new value).
 * v1.23 part 1: the storage limit settings (§6.14) and two internal "last sent" dates.
 */
@Injectable()
export class SettingsService {
  constructor(
    @InjectRepository(AppSetting)
    private readonly settings: Repository<AppSetting>,
    private readonly config: ConfigService<EnvVars, true>,
    private readonly audit: AuditService,
  ) {}

  /** true when ANTHROPIC_API_KEY is set (never returns or logs the key). */
  aiAvailable(): boolean {
    const key = this.config.get('ANTHROPIC_API_KEY', { infer: true });
    return typeof key === 'string' && key.trim().length > 0;
  }

  /** The stored raw values of `keys` (missing rows are absent from the map). */
  private async raw(keys: SettingKey[]): Promise<Map<string, string>> {
    const rows = await this.settings.find({ where: { key: In(keys) } });
    return new Map(rows.map((r) => [r.key, r.value]));
  }

  async noticeExtractionMethod(): Promise<NoticeExtractionMethod> {
    const value = (await this.raw([SETTING_KEYS.noticeExtractionMethod])).get(
      SETTING_KEYS.noticeExtractionMethod,
    );
    return isNoticeExtractionMethod(value)
      ? value
      : SETTING_DEFAULTS.noticeExtractionMethod;
  }

  /** v1.23: limit, warning threshold and cleanup on / off (defaults for missing or bad rows). */
  async storageSettings(): Promise<StorageSettings> {
    const raw = await this.raw([
      SETTING_KEYS.storageLimitGb,
      SETTING_KEYS.storageWarningPercent,
      SETTING_KEYS.storageCleanupEnabled,
    ]);
    return {
      limitGb: parseIntSetting(
        raw.get(SETTING_KEYS.storageLimitGb),
        STORAGE_LIMIT_GB_MIN,
        STORAGE_LIMIT_GB_MAX,
        SETTING_DEFAULTS.storageLimitGb,
      ),
      warningPercent: parseIntSetting(
        raw.get(SETTING_KEYS.storageWarningPercent),
        STORAGE_WARNING_PERCENT_MIN,
        STORAGE_WARNING_PERCENT_MAX,
        SETTING_DEFAULTS.storageWarningPercent,
      ),
      cleanupEnabled: parseBoolSetting(
        raw.get(SETTING_KEYS.storageCleanupEnabled),
        SETTING_DEFAULTS.storageCleanupEnabled,
      ),
    };
  }

  /** v1.23 internal marker (e.g. the Dhaka date of the last storage warning); null when unset. */
  async marker(
    key:
      | typeof SETTING_KEYS.storageWarningSentOn
      | typeof SETTING_KEYS.storageOverLimitSentOn,
  ): Promise<string | null> {
    return (await this.raw([key])).get(key) ?? null;
  }

  /** v1.23 internal marker write (not audited: no admin changed anything). */
  async setMarker(
    key:
      | typeof SETTING_KEYS.storageWarningSentOn
      | typeof SETTING_KEYS.storageOverLimitSentOn,
    value: string,
  ): Promise<void> {
    await this.write(key, value, null);
  }

  async get(): Promise<AppSettingsDto> {
    const storage = await this.storageSettings();
    return {
      noticeExtractionMethod: await this.noticeExtractionMethod(),
      aiAvailable: this.aiAvailable(),
      storageLimitGb: storage.limitGb,
      storageWarningPercent: storage.warningPercent,
      storageCleanupEnabled: storage.cleanupEnabled,
    };
  }

  private async write(
    key: SettingKey,
    value: string,
    actorId: string | null,
  ): Promise<void> {
    const row =
      (await this.settings.findOne({ where: { key } })) ??
      this.settings.create({ key });
    row.value = value;
    row.updatedById = actorId;
    await this.settings.save(row);
  }

  async update(
    actor: AuthUser,
    dto: UpdateAppSettingsDto,
    ip: string | null,
  ): Promise<AppSettingsDto> {
    if (
      dto.noticeExtractionMethod === undefined &&
      dto.storageLimitGb === undefined &&
      dto.storageWarningPercent === undefined &&
      dto.storageCleanupEnabled === undefined
    )
      throw new BadRequestException(SETTINGS_MESSAGES.nothingToChange);
    if (dto.noticeExtractionMethod === 'AI' && !this.aiAvailable())
      throw new BadRequestException(SETTINGS_MESSAGES.aiUnavailable);

    const current = await this.get();
    const changes: Array<{ key: SettingKey; before: string; after: string }> =
      [];
    type Value = string | number | boolean;
    const add = (key: SettingKey, before: Value, after: Value | undefined) => {
      if (after !== undefined && after !== before)
        changes.push({ key, before: String(before), after: String(after) });
    };
    add(
      SETTING_KEYS.noticeExtractionMethod,
      current.noticeExtractionMethod,
      dto.noticeExtractionMethod,
    );
    add(
      SETTING_KEYS.storageLimitGb,
      current.storageLimitGb,
      dto.storageLimitGb,
    );
    add(
      SETTING_KEYS.storageWarningPercent,
      current.storageWarningPercent,
      dto.storageWarningPercent,
    );
    add(
      SETTING_KEYS.storageCleanupEnabled,
      current.storageCleanupEnabled,
      dto.storageCleanupEnabled,
    );

    for (const change of changes) {
      await this.write(change.key, change.after, actor.id);
      await this.audit.log({
        actorId: actor.id,
        action: AuditAction.SETTING_CHANGED,
        entityType: 'setting',
        entityId: null,
        before: { key: change.key, value: change.before },
        after: { key: change.key, value: change.after },
        ip,
      });
    }
    return this.get();
  }
}
