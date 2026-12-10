import { OfficeScopeModule } from '../office-scope/office-scope.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GuestsModule } from '../guests/guests.module';
import { DecisionStorageModule } from '../decisions/decision-storage.service';
import { User } from '../users/entities/user.entity';
import { ConflictEngineService } from './conflict-engine.service';
import { ConflictsController } from './conflicts.controller';
import { ConflictsService } from './conflicts.service';
import { MeetingConflict } from './entities/meeting-conflict.entity';
import { MeetingGuest } from './entities/meeting-guest.entity';
import { MeetingParticipant } from './entities/meeting-participant.entity';
import { MeetingReminder } from './entities/meeting-reminder.entity';
import { MeetingReminderService } from './meeting-reminder.service';
import { Meeting } from './entities/meeting.entity';
import { MeetingNotifierService } from './meeting-notifier.service';
import { MeetingSchedulerService } from './meeting-scheduler.service';
import { MeetingsController } from './meetings.controller';
import { MeetingsService } from './meetings.service';
import { OfflineMeetingsController } from './offline/offline-meetings.controller';
import { OfflineMeetingsService } from './offline/offline-meetings.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Meeting,
      MeetingParticipant,
      MeetingConflict,
      MeetingGuest,
      MeetingReminder,
      User,
    ]),
    DecisionStorageModule,
    OfficeScopeModule,
    GuestsModule,
  ],
  controllers: [
    MeetingsController,
    ConflictsController,
    // v1.27 part C: GET /me/offline-meetings (Android app offline view).
    OfflineMeetingsController,
  ],
  providers: [
    MeetingsService,
    ConflictEngineService,
    MeetingNotifierService,
    ConflictsService,
    MeetingSchedulerService,
    MeetingReminderService,
    OfflineMeetingsService,
  ],
  exports: [MeetingsService],
})
export class MeetingsModule {}
