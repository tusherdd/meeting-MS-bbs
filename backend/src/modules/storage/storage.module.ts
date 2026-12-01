import { Module } from '@nestjs/common';
import { DecisionStorageModule } from '../decisions/decision-storage.service';
import { SettingsModule } from '../settings/settings.module';
import { StorageController } from './storage.controller';
import { StorageService } from './storage.service';

/** Storage limit + nightly cleanup of old meeting files (v1.23 part 1, SPEC.md §6.14). */
@Module({
  imports: [SettingsModule, DecisionStorageModule],
  controllers: [StorageController],
  providers: [StorageService],
})
export class StorageModule {}
