import {
  BadGatewayException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationShutdown,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { PushTestResponseDto, RegisterDeviceDto } from './dto/device.dto';
import { DeviceToken } from './entities/device-token.entity';
import { PUSH_SENDER, type PushSender } from './firebase-sender';
import { PUSH_MESSAGES, PUSH_TEXTS } from './push.messages';

/** What one push says; `data` values are strings (FCM rule). */
export interface PushPayload {
  title: string;
  body: string;
  data: Record<string, string>;
}

export interface PushDelivery {
  /** Phones (tokens) the message was meant for. */
  devices: number;
  /** Phones Firebase accepted it for. */
  sent: number;
}

/** sendEachForMulticast takes at most 500 tokens per call. */
export const PUSH_BATCH_SIZE = 500;
/** Old phones of one officer beyond this are forgotten (least recently seen first). */
export const MAX_DEVICES_PER_USER = 10;

/**
 * v1.26 (SPEC.md §6.5): officers' phones and sending to them through Firebase. Disabled (no
 * sender) when FIREBASE_SERVICE_ACCOUNT_FILE is unset or unusable: tokens are still stored,
 * nothing is sent. Sending never throws; failures are one short WARN line without tokens.
 */
@Injectable()
export class PushService implements OnApplicationShutdown {
  private readonly logger = new Logger(PushService.name);

  constructor(
    @InjectRepository(DeviceToken)
    private readonly tokens: Repository<DeviceToken>,
    @Inject(PUSH_SENDER) private readonly sender: PushSender | null,
  ) {}

  get enabled(): boolean {
    return this.sender !== null;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.sender?.close().catch(() => undefined);
  }

  /**
   * Saves the phone for this user. A token already known (also for another user: shared phone,
   * account switch) is moved to this user and refreshed.
   */
  async register(userId: string, dto: RegisterDeviceDto): Promise<void> {
    await this.tokens.upsert(
      {
        userId,
        token: dto.token,
        platform: dto.platform,
        appVersion: dto.appVersion ?? null,
        lastSeenAt: new Date(),
      },
      { conflictPaths: ['token'] },
    );
    const stale = await this.tokens.find({
      select: { id: true },
      where: { userId },
      order: { lastSeenAt: 'DESC', id: 'ASC' },
      skip: MAX_DEVICES_PER_USER,
    });
    if (stale.length > 0) {
      await this.tokens.delete({ id: In(stale.map((s) => s.id)) });
    }
  }

  /** Forgets the phone (app logout). Only the caller's own token; unknown tokens are fine. */
  async unregister(userId: string, token: string): Promise<void> {
    await this.tokens.delete({ userId, token });
  }

  /** Sends one push to every phone of these users. Never throws. */
  async sendToUsers(
    userIds: readonly string[],
    payload: PushPayload,
  ): Promise<PushDelivery> {
    const ids = [...new Set(userIds)];
    if (!this.sender || ids.length === 0) return { devices: 0, sent: 0 };
    let tokens: string[];
    try {
      const rows = await this.tokens.find({
        select: { token: true },
        where: { userId: In(ids) },
      });
      tokens = rows.map((r) => r.token);
    } catch (err) {
      this.warn('Push: loading device tokens failed', err);
      return { devices: 0, sent: 0 };
    }
    let sent = 0;
    const dead: string[] = [];
    for (let i = 0; i < tokens.length; i += PUSH_BATCH_SIZE) {
      const batch = tokens.slice(i, i + PUSH_BATCH_SIZE);
      try {
        const result = await this.sender.send({ ...payload, tokens: batch });
        sent += result.successCount;
        dead.push(...result.invalidTokens);
      } catch (err) {
        this.warn(`Push: sending to ${batch.length} device(s) failed`, err);
      }
    }
    if (dead.length > 0) {
      try {
        await this.tokens.delete({ token: In(dead) });
        this.logger.log(`Push: removed ${dead.length} invalid device token(s)`);
      } catch (err) {
        this.warn('Push: removing invalid device tokens failed', err);
      }
    }
    return { devices: tokens.length, sent };
  }

  /** POST /devices/test: "পরীক্ষামূলক বিজ্ঞপ্তি" to my own phones, answered after sending. */
  async sendTest(userId: string): Promise<PushTestResponseDto> {
    if (!this.sender)
      throw new ServiceUnavailableException(PUSH_MESSAGES.disabled);
    const devices = await this.tokens.countBy({ userId });
    if (devices === 0) throw new NotFoundException(PUSH_MESSAGES.noDevice);
    const result = await this.sendToUsers([userId], {
      title: PUSH_TEXTS.testTitle,
      body: PUSH_TEXTS.testBody,
      data: { type: 'PUSH_TEST', url: '/dashboard' },
    });
    if (result.sent === 0)
      throw new BadGatewayException(PUSH_MESSAGES.testFailed);
    return { devices: result.devices, sent: result.sent };
  }

  /** One line, no stack, no tokens (Firebase errors name the failing request, not the token). */
  private warn(what: string, err: unknown): void {
    const code = (err as { code?: unknown } | null)?.code;
    const text = err instanceof Error ? err.message : String(err);
    this.logger.warn(
      `${what}: ${typeof code === 'string' ? `${code} ` : ''}${text}`
        .replace(/\s+/g, ' ')
        .slice(0, 200),
    );
  }
}
