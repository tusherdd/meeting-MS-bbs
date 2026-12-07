import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { EnvVars } from '../../config/env.validation';
import { AfterCommit } from './after-commit';
import { DevicesController } from './devices.controller';
import { DeviceToken } from './entities/device-token.entity';
import { createFirebaseSender, PUSH_SENDER } from './firebase-sender';
import { PushService } from './push.service';

/**
 * v1.26 (SPEC.md §6.5): push notifications to the Android app. Imported by NotificationsModule
 * (PushChannel) and the meeting reminders; the health check reports `push`.
 */
@Module({
  imports: [TypeOrmModule.forFeature([DeviceToken])],
  controllers: [DevicesController],
  providers: [
    {
      provide: PUSH_SENDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvVars, true>) =>
        createFirebaseSender(
          config.get('FIREBASE_SERVICE_ACCOUNT_FILE', { infer: true }),
          new Logger('PushService'),
        ),
    },
    PushService,
    AfterCommit,
  ],
  exports: [PushService, AfterCommit],
})
export class PushModule {}
