import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EmailChannel } from './channels/email.channel';
import { InAppChannel } from './channels/in-app.channel';
import { PushChannel } from './channels/push.channel';
import { PushModule } from '../push/push.module';
import {
  NOTIFICATION_CHANNELS,
  type NotificationChannel,
} from './channels/notification-channel';
import { Notification } from './entities/notification.entity';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

/** Global: every module notifies users through NotificationsService.notify(). */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Notification]), PushModule],
  controllers: [NotificationsController],
  providers: [
    InAppChannel,
    EmailChannel,
    PushChannel, // v1.26
    // Add a new channel (SMS, WhatsApp) here — business code does not change.
    {
      provide: NOTIFICATION_CHANNELS,
      inject: [InAppChannel, EmailChannel, PushChannel],
      useFactory: (...channels: NotificationChannel[]) => channels,
    },
    NotificationsService,
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
